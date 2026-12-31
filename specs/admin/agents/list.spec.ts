/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for `GET /api/admin/agents` — the agent INDEX.
 *
 * Endpoint:
 *   - GET /api/admin/agents — the agents this app exposes as conversation
 *     sources, cursor-paginated, mirroring `GET /api/admin/buckets` so the
 *     sidebar's shared `fetchItems(url, 'items')` reader consumes it unchanged.
 *
 * Source story: docs/user-stories/as-business-admin/admin/agents/list.md
 * Schemas:
 *   - Response — src/domain/models/api/admin/agents/list.ts
 *   - Shared cursor — src/domain/models/api/cursor-pagination.ts
 *   - Projection — src/domain/models/app/agents/agent-identity.ts (`declaredAgentNames`)
 *
 * RBAC: admin / operator may read; member + unauthenticated → 404
 * (anti-enumeration — never 401/403).
 *
 * **Why the index exists**: the sidebar's object lists are HTTP reads, not the
 * app config the surface builder sees (`admin-sidebar-groups-data.ts`). Without
 * an index the Conversations disclosure renders "No items." while the page has
 * agents. The index and the surface therefore project through the SAME
 * `declaredAgentNames()` so the two enumerations cannot diverge.
 */

import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import {
  agentAdminDetailSchema,
  agentsListResponseSchema,
} from '@/domain/models/api/admin/agents/list'
import { saveConsoleLanguage } from '@/specs/admin/console/_helpers'
import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/** An app declaring three agents, in the order the operator wrote them. */
const AGENTS_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
  ],
  agents: [
    { name: 'support-assistant', role: 'member', systemPrompt: 'You are the support assistant.' },
    { name: 'project-helper', role: 'member', systemPrompt: 'You are the project helper.' },
    { name: 'project-historian', role: 'member', systemPrompt: 'You are the project historian.' },
  ],
} as const

/** An app declaring NO agents — the console must still be usable. */
const NO_AGENTS_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
  ],
} as const

const ADMIN = {
  email: 'admin@example.com',
  password: 'AdminPass123!',
  name: 'Agents Admin',
} as const

test.describe('US-ADMIN-AGENTS-LIST: list the app’s conversation-source agents', () => {
  test(
    'APP-ADMIN-AGENTS-LIST-001: admin receives 200 with the canonical shape — every declared agent in declaration order, then ends with the System Agent',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app declaring three agents, and an admin signed in.
      await startServerWithSchema(AGENTS_APP, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator reads the agent index.
      const response = await page.request.get('/api/admin/agents')

      // THEN: 200 with the canonical envelope, and the enumerated set is the
      // three declarations IN ORDER, ending with the built-in System Agent.
      // The app's own agents come first, so a page landing on the first row
      // lands on the app's agent rather than the engine's.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(decodeSafe(agentsListResponseSchema)(body).success).toBe(true)
      expect(body.items.map((item: { name: string }) => item.name)).toEqual([
        'support-assistant',
        'project-helper',
        'project-historian',
        'system',
      ])

      // THEN: exactly one item is flagged as the general-purpose agent.
      expect(body.items.filter((item: { isSystem: boolean }) => item.isSystem)).toHaveLength(1)
      expect(body.items[3]).toMatchObject({ name: 'system', isSystem: true })
      expect(body.items[0]).toMatchObject({ name: 'support-assistant', isSystem: false })
    }
  )

  test(
    'APP-ADMIN-AGENTS-LIST-002: an app declaring NO agents still lists the built-in System Agent, so the page is usable rather than empty',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app that declares no agents at all.
      await startServerWithSchema(NO_AGENTS_APP, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator reads the agent index.
      const response = await page.request.get('/api/admin/agents')

      // THEN: the System Agent is still enumerated — the console has somewhere
      // to send the operator, because `/api/ai/chat` conversations exist whether
      // or not the app declares an agent.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.items).toHaveLength(1)
      expect(body.items[0]).toMatchObject({ name: 'system', isSystem: true })
      expect(body.nextCursor).toBeNull()
    }
  )

  test(
    'APP-ADMIN-AGENTS-LIST-003: unauthenticated and member callers receive 404 on the bare index path (not 401/403)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signOut, createAuthenticatedMember }) => {
      // GIVEN: an app with agents declared.
      await startServerWithSchema(AGENTS_APP, { adminBootstrap: ADMIN })

      // POSITIVE CONTROL — without this the whole test is vacuous: a 404 for an
      // anonymous caller proves gating only if the SAME path answers 200 for an
      // admin. An absent route 404s everyone.
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const asAdmin = await page.request.get('/api/admin/agents')
      expect(asAdmin.status()).toBe(200)

      // WHEN: an unauthenticated caller probes the SEGMENT-LESS index path.
      // (Hono's `/api/admin/agents/*` wildcard needs at least one further
      // segment, so the bare path's gating comes from the trailing
      // `/api/admin/*` defence-in-depth guard — this asserts that it holds.)
      await signOut()
      const anonymous = await page.request.get('/api/admin/agents')

      // THEN: 404 — the route must not be an existence oracle.
      expect(anonymous.status()).toBe(404)

      // WHEN: an authenticated NON-admin (member) reads the same path.
      await createAuthenticatedMember({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'Member One',
      })
      const asMember = await page.request.get('/api/admin/agents')

      // THEN: also 404 — the role is masked, never reported as 403.
      expect(asMember.status()).toBe(404)
      expect((await asMember.json()).items).toBeUndefined()
    }
  )

  test(
    'APP-ADMIN-AGENTS-LIST-004: the index enumerates exactly the agents the Conversations page can open — one projection, two consumers',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app with three declared agents.
      await startServerWithSchema(AGENTS_APP, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator reads the index the SIDEBAR uses...
      const response = await page.request.get('/api/admin/agents')
      const indexNames = (await response.json()).items.map((item: { name: string }) => item.name)

      // ...and every enumerated agent's own Conversations page is opened.
      const statuses = await Promise.all(
        indexNames.map(async (name: string) => {
          const conversations = await page.request.get(`/api/admin/agents/${name}/conversations`)
          return { name, status: conversations.status() }
        })
      )

      // THEN: every advertised agent opens. The sidebar cannot list an agent
      // whose page 404s — the failure this endpoint exists to make impossible.
      expect(statuses).toEqual(indexNames.map((name: string) => ({ name, status: 200 })))

      // THEN: and an agent the index did NOT advertise is genuinely absent, so
      // the equality above is a real match rather than a permissive one.
      const undeclared = await page.request.get('/api/admin/agents/no-such-agent/conversations')
      expect(undeclared.status()).toBe(404)
      expect(indexNames).not.toContain('no-such-agent')
    }
  )

  test(
    'APP-ADMIN-AGENTS-LIST-005: declaring an agent named "system" is rejected at config validation, because the name is reserved for the built-in System Agent',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: an operator declares an agent using the reserved name.
      // `system` is legal kebab-case, so nothing but an explicit reservation
      // stops it colliding with the built-in System Agent — two different
      // agents behind one name and one URL.
      const boot = startServerWithSchema({
        ...NO_AGENTS_APP,
        agents: [{ name: 'system', role: 'member', systemPrompt: 'Collides.' }],
      })

      // THEN: boot is refused, and the message names the reserved word so the
      // operator can act on it without reading the source.
      await expect(boot).rejects.toThrow(/'system' is reserved/)
    }
  )

  test(
    'APP-ADMIN-AGENTS-LIST-006: the index emits exactly one agent.list.queried audit entry with resource.type "agent"',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: an app with agents, and an admin signed in.
      await startServerWithSchema(AGENTS_APP, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator reads the index once.
      const response = await page.request.get('/api/admin/agents')
      expect(response.status()).toBe(200)

      // THEN: exactly one audit row, carrying the canonical resource type.
      const rows = await executeQuery(
        `SELECT action, resource_type, result FROM system.audit_log WHERE action = 'agent.list.queried'`
      )
      expect(rows.rows).toHaveLength(1)
      expect(rows.rows[0]).toMatchObject({
        action: 'agent.list.queried',
        resource_type: 'agent',
        result: 'success',
      })
    }
  )

  test(
    'APP-ADMIN-AGENTS-LIST-007: each agent carries a label — its name humanised, and System for the built-in agent, Système for an operator reading the console in French',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: three declared agents, none of which declares a label
      await startServerWithSchema(AGENTS_APP, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator reads the index
      const response = await page.request.get('/api/admin/agents')
      expect(response.status()).toBe(200)
      const body = (await response.json()) as {
        readonly items: ReadonlyArray<{ readonly name: string; readonly label: string }>
      }

      // THEN: each item's label is the name a person reads, declared agents in
      // declaration order and the System Agent last
      expect(body.items.map(({ name, label }) => ({ name, label }))).toEqual([
        { name: 'support-assistant', label: 'Support assistant' },
        { name: 'project-helper', label: 'Project helper' },
        { name: 'project-historian', label: 'Project historian' },
        { name: 'system', label: 'System' },
      ])
      expect(decodeSafe(agentsListResponseSchema)(body).success).toBe(true)

      // WHEN: the operator reads the console in French
      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'fr-FR')
      const french = await (await page.request.get('/api/admin/agents')).json()

      // THEN: the built-in agent reads Système; a declared agent keeps its name
      expect(french.items[3]).toMatchObject({ name: 'system', label: 'Système' })
      expect(french.items[0]).toMatchObject({
        name: 'support-assistant',
        label: 'Support assistant',
      })
    }
  )

  test(
    'APP-ADMIN-AGENTS-LIST-008: GET /api/admin/agents/:name reads one agent — its label, model, tools with the label a person reads for each, and conversation count — and answers 404 for a name the index does not list, and to a member',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, signOut, executeQuery }) => {
      // GIVEN: the support assistant, on the instance's AI_MODEL, with two actions, which
      // two people have each talked to once
      await startServerWithSchema(
        {
          ...AGENTS_APP,
          agents: [
            {
              name: 'support-assistant',
              role: 'member',
              systemPrompt: 'You are the support assistant.',
              tools: { tables: ['tickets'], actions: ['record.read', 'record.list'] },
            },
          ],
        },
        { adminBootstrap: ADMIN, env: { AI_MODEL: 'mistral-small' } }
      )
      const camille = await signUp({
        email: 'camille.martin@example.com',
        password: 'CustomerPass123!',
        name: 'Camille Martin',
      })
      await executeQuery(
        `INSERT INTO system.ai_conversations (id, user_id, session_id, agent_name, title, created_at, updated_at)
         VALUES ('conv-1', $1, 'sess-1', 'support-assistant', 'Ticket 88 status', NOW(), NOW()),
                ('conv-2', $1, 'sess-2', 'support-assistant', 'Reopen ticket 91', NOW(), NOW())`,
        [camille.user.id]
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator reads the agent
      const response = await page.request.get('/api/admin/agents/support-assistant')

      // THEN: it answers the agent's label, model, tools (each with the label a
      // person reads, in English) and thread count
      expect(response.status()).toBe(200)
      const agent = await response.json()
      expect(decodeSafe(agentAdminDetailSchema)(agent).success).toBe(true)
      expect(agent).toEqual({
        name: 'support-assistant',
        label: 'Support assistant',
        isSystem: false,
        model: 'mistral-small',
        tools: ['record.read', 'record.list'],
        toolLabels: ['Record read', 'Record list'],
        conversationCount: 2,
      })

      // AND: the built-in agent reads too, labelled System
      const system = await page.request.get('/api/admin/agents/system')
      expect(system.status()).toBe(200)
      expect(await system.json()).toMatchObject({ name: 'system', label: 'System', isSystem: true })

      // AND: a name the index does not list answers 404, like its conversations
      expect((await page.request.get('/api/admin/agents/no-such-agent')).status()).toBe(404)

      // AND: a member is refused with 404, proven against the admin's 200 above
      await signOut()
      await signIn({ email: 'camille.martin@example.com', password: 'CustomerPass123!' })
      expect((await page.request.get('/api/admin/agents/support-assistant')).status()).toBe(404)
    }
  )

  // APP-ADMIN-AGENTS-LIST-009 — the key is DEC-796.
  test(
    'APP-ADMIN-AGENTS-LIST-009: an agent declaring a description carries it on its list item, and an agent declaring none carries no description key',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the support assistant saying what it is for, the project helper
      // saying nothing
      await startServerWithSchema(
        {
          ...AGENTS_APP,
          agents: [
            {
              ...AGENTS_APP.agents[0],
              description: 'Answers customers from the help centre, hands over to a person.',
            },
            AGENTS_APP.agents[1],
          ],
        },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin lists the agents
      const response = await page.request.get('/api/admin/agents')
      expect(response.status()).toBe(200)
      const items = ((await response.json()) as { items: ReadonlyArray<Record<string, unknown>> })
        .items
      const byName = new Map(items.map((item) => [item['name'], item]))

      // THEN: the support assistant carries its sentence
      expect(byName.get('support-assistant')?.['description']).toBe(
        'Answers customers from the help centre, hands over to a person.'
      )
      // AND: the project helper, which declares none, has no description key
      expect(byName.get('project-helper')).toBeDefined()
      expect(Object.keys(byName.get('project-helper') ?? {})).not.toContain('description')
    }
  )

  test(
    'APP-ADMIN-AGENTS-LIST-REGRESSION: an operator lists the agents, opens the System Agent and a declared one, and is refused when not an admin',
    { tag: ['@regression', '@domain:admin'] },
    async ({
      page,
      startServerWithSchema,
      signIn,
      signOut,
      createAuthenticatedMember,
      executeQuery,
    }) => {
      await startServerWithSchema(
        {
          ...AGENTS_APP,
          agents: [
            {
              ...AGENTS_APP.agents[0],
              description: 'Answers customers from the help centre, hands over to a person.',
            },
            ...AGENTS_APP.agents.slice(1),
          ],
        },
        { adminBootstrap: ADMIN }
      )

      await test.step('APP-ADMIN-AGENTS-LIST-001: the index lists the declared agents and ends with the System Agent', async () => {
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const response = await page.request.get('/api/admin/agents')
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(decodeSafe(agentsListResponseSchema)(body).success).toBe(true)
        expect(body.items[0]).toMatchObject({ name: 'support-assistant', isSystem: false })
        expect(body.items[3]).toMatchObject({ name: 'system', isSystem: true })
        expect(body.items).toHaveLength(4)
      })

      await test.step('APP-ADMIN-AGENTS-LIST-004: every advertised agent opens', async () => {
        for (const name of ['system', 'support-assistant', 'project-historian']) {
          const conversations = await page.request.get(`/api/admin/agents/${name}/conversations`)
          expect(conversations.status()).toBe(200)
        }
      })

      await test.step('APP-ADMIN-AGENTS-LIST-006: the read leaves exactly one agent.list.queried audit entry', async () => {
        const rows = await executeQuery(
          `SELECT action, resource_type FROM system.audit_log WHERE action = 'agent.list.queried'`
        )
        expect(rows.rows).toHaveLength(1)
        expect(rows.rows[0]).toMatchObject({ resource_type: 'agent' })
      })

      await test.step('APP-ADMIN-AGENTS-LIST-008: GET /api/admin/agents/:name reads one agent with its label, tools and conversation count, and answers 404 for a name the index does not list', async () => {
        await executeQuery(
          `INSERT INTO system.ai_conversations (id, user_id, session_id, agent_name, title, created_at, updated_at)
           SELECT 'conv-list-008', id, 'sess-list-008', 'support-assistant', 'Ticket 88 status', NOW(), NOW()
             FROM auth.user WHERE email = $1`,
          [ADMIN.email]
        )
        const response = await page.request.get('/api/admin/agents/support-assistant')
        expect(response.status()).toBe(200)
        const agent = await response.json()
        expect(decodeSafe(agentAdminDetailSchema)(agent).success).toBe(true)
        expect(agent).toMatchObject({
          name: 'support-assistant',
          label: 'Support assistant',
          isSystem: false,
          tools: [],
          conversationCount: 1,
        })
        const system = await page.request.get('/api/admin/agents/system')
        expect(await system.json()).toMatchObject({
          name: 'system',
          label: 'System',
          isSystem: true,
        })
        expect((await page.request.get('/api/admin/agents/no-such-agent')).status()).toBe(404)
      })

      await test.step('APP-ADMIN-AGENTS-LIST-007: each agent carries a label — its name humanised, and Système for an operator reading the console in French', async () => {
        const body = await (await page.request.get('/api/admin/agents')).json()
        expect(body.items.map(({ label }: { label: string }) => label)).toEqual([
          'Support assistant',
          'Project helper',
          'Project historian',
          'System',
        ])
        await page.goto('/_admin/profile')
        await saveConsoleLanguage(page, 'fr-FR')
        const french = await (await page.request.get('/api/admin/agents')).json()
        expect(french.items[3]).toMatchObject({ name: 'system', label: 'Système' })
        expect(french.items[0]).toMatchObject({ label: 'Support assistant' })
      })

      await test.step('APP-ADMIN-AGENTS-LIST-009: an agent declaring a description carries it on its list item, and an agent declaring none carries no description key', async () => {
        const items = (
          (await (await page.request.get('/api/admin/agents')).json()) as {
            items: ReadonlyArray<Record<string, unknown>>
          }
        ).items
        const byName = new Map(items.map((item) => [item['name'], item]))
        expect(byName.get('support-assistant')?.['description']).toBe(
          'Answers customers from the help centre, hands over to a person.'
        )
        expect(byName.get('project-helper')).toBeDefined()
        expect(Object.keys(byName.get('project-helper') ?? {})).not.toContain('description')
      })

      await test.step('APP-ADMIN-AGENTS-LIST-003: a member is refused with 404', async () => {
        await signOut()
        await createAuthenticatedMember({
          email: 'member@example.com',
          password: 'MemberPass123!',
          name: 'Member One',
        })
        const asMember = await page.request.get('/api/admin/agents')
        expect(asMember.status()).toBe(404)
        // APP-ADMIN-AGENTS-LIST-008: one agent is refused to a member the same way
        expect((await page.request.get('/api/admin/agents/support-assistant')).status()).toBe(404)
      })

      await test.step('APP-ADMIN-AGENTS-LIST-002: an app declaring no agents still offers the System Agent', async () => {
        await startServerWithSchema(NO_AGENTS_APP, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const response = await page.request.get('/api/admin/agents')
        expect(response.status()).toBe(200)
        const { items } = await response.json()
        expect(items).toHaveLength(1)
        expect(items[0]).toMatchObject({ name: 'system', isSystem: true })
      })

      await test.step('APP-ADMIN-AGENTS-LIST-005: declaring an agent named "system" is refused at boot', async () => {
        await expect(
          startServerWithSchema({
            ...NO_AGENTS_APP,
            agents: [{ name: 'system', role: 'member', systemPrompt: 'Collides.' }],
          })
        ).rejects.toThrow(/'system' is reserved/)
      })
    }
  )
})
