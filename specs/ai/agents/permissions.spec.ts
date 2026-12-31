/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables } from '@/specs/fixtures'

/** The fixtures a test receives, for the scenarios its regression replays. */
type Fx = Parameters<Parameters<typeof test>[2]>[0]

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Agent RBAC Integration
 *
 * Source: src/domain/models/app/agents/permissions.ts
 */

test.describe('US-AI-AGENTS-PERMISSIONS: Agent RBAC Integration via auth.user', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    "APP-AI-AGENT-PERMS-001: Agent is created in auth.user with type='agent' on first server startup",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: A schema with an agent named 'support-agent' role: member
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        agents: [{ name: 'support-agent', role: 'member', systemPrompt: 'Support agent.' }],
      })

      // WHEN: Querying the auth.user table for agent users
      const result = await executeQuery(
        "SELECT name, email, role, type FROM auth.user WHERE type = 'agent'"
      )

      // THEN: The agent is stored with type='agent' and synthetic email
      expect(result.rows).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: 'support-agent',
            type: 'agent',
          }),
        ])
      )
    }
  )

  test(
    'APP-AI-AGENT-PERMS-002: Agent email follows pattern {name}@agents.sovrium.local',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: A schema with an agent named 'email-test-agent'
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        agents: [{ name: 'email-test-agent', role: 'member', systemPrompt: 'Email test agent.' }],
      })

      // WHEN: Querying the auth.user table for the agent
      const result = await executeQuery(
        "SELECT email FROM auth.user WHERE name = 'email-test-agent'"
      )

      // THEN: The agent email matches the pattern {name}@agents.sovrium.local
      expect(result.rows[0].email).toBe('email-test-agent@agents.sovrium.local')
    }
  )

  test(
    'APP-AI-AGENT-PERMS-003: Agent inherits all table/field permissions of its assigned role',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai }) => {
      // GIVEN: An agent with role 'member' that has read access to tickets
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
            permissions: { read: ['member'], create: ['member'], update: ['member'] },
          },
        ],
        agents: [
          {
            name: 'rbac-agent',
            role: 'member',
            systemPrompt: 'RBAC agent.',
            tools: { tables: ['tickets'], actions: ['record.read', 'record.update'] },
          },
        ],
      })
      await ai.seedResponse('read', 'Reading tickets.')

      // WHEN: A signed-in caller has the agent read tickets (allowed by member
      // role). The subject here is the AGENT's inherited role, not the caller's
      // — the caller only needs to clear the trigger gate (APP-AI-AGENT-PERMS-012).
      await createAuthenticatedMember({ email: 'member@example.com' })
      const response = await request.post('/api/agents/rbac-agent/execute', {
        data: { action: 'record.read', table: 'tickets' },
      })

      // THEN: The action succeeds because the member role has read access
      expect(response.status()).toBe(200)

      // AI readback: verify AI was called
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
    }
  )

  test(
    'APP-AI-AGENT-PERMS-004: Changing agent role in config updates the auth.user record on next startup',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: An agent initially configured with role: member
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        agents: [{ name: 'promoted-agent', role: 'member', systemPrompt: 'Will be promoted.' }],
      })

      // Verify initial role
      const before = await executeQuery("SELECT role FROM auth.user WHERE name = 'promoted-agent'")
      expect(before.rows[0].role).toBe('member')

      // WHEN: Server restarts with the agent's role changed to admin
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        agents: [{ name: 'promoted-agent', role: 'admin', systemPrompt: 'Promoted agent.' }],
      })

      // THEN: The auth.user record reflects the new role
      const after = await executeQuery("SELECT role FROM auth.user WHERE name = 'promoted-agent'")
      expect(after.rows[0].role).toBe('admin')
    }
  )

  test(
    'APP-AI-AGENT-PERMS-005: Removing an agent from config disables (soft-deletes) the auth.user record',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: A schema with an agent that gets removed in the next startup
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        agents: [{ name: 'temporary-agent', role: 'member', systemPrompt: 'Temporary agent.' }],
      })

      // Verify agent exists
      const before = await executeQuery(
        "SELECT name FROM auth.user WHERE name = 'temporary-agent' AND type = 'agent'"
      )
      expect(before.rows).toHaveLength(1)

      // WHEN: Server restarts without the agent in config.
      // `agents` is omitted entirely — an empty array fails the
      // AgentsSchema `minItems(1)` constraint at decode time.
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // THEN: The agent user is soft-deleted (disabled, not physically removed)
      const after = await executeQuery(
        "SELECT name, deleted_at FROM auth.user WHERE name = 'temporary-agent' AND type = 'agent'"
      )
      expect(after.rows).toHaveLength(1)
      expect(after.rows[0].deleted_at).not.toBeNull()
    }
  )

  test(
    "APP-AI-AGENT-PERMS-006: Agent actions appear in activity log with actor.type = 'agent'",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai }) => {
      // GIVEN: An agent that performs an action
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'activity-agent',
            role: 'member',
            systemPrompt: 'Activity logging agent.',
            tools: { tables: ['tickets'], actions: ['record.read'] },
          },
        ],
      })

      // The activity log endpoint requires an authenticated session.
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await ai.seedResponse('read', 'Reading tickets.')

      // WHEN: The agent reads from the tickets table
      await request.post('/api/agents/activity-agent/execute', {
        data: { action: 'record.read', table: 'tickets' },
      })

      // THEN: The activity log records the action with actor.type = 'agent'
      const activityResponse = await request.get('/api/activity')
      const activity = await activityResponse.json()
      expect(activity.entries).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            actor: expect.objectContaining({ type: 'agent' }),
          }),
        ])
      )

      // AI readback: verify AI was called
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
    }
  )

  test(
    'APP-AI-AGENT-PERMS-007: Agent activity log entries include actor.name matching the agent config name',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai }) => {
      // GIVEN: An agent named 'named-agent' performs an action
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'named-agent',
            role: 'member',
            systemPrompt: 'Named agent.',
            tools: { tables: ['tickets'], actions: ['record.read'] },
          },
        ],
      })

      // The activity log endpoint requires an authenticated session.
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await ai.seedResponse('read', 'Reading.')

      // WHEN: The agent executes an action
      await request.post('/api/agents/named-agent/execute', {
        data: { action: 'record.read', table: 'tickets' },
      })

      // THEN: Activity log includes actor.name = 'named-agent'
      const activityResponse = await request.get('/api/activity')
      const activity = await activityResponse.json()
      expect(activity.entries).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            actor: expect.objectContaining({ name: 'named-agent' }),
          }),
        ])
      )

      // AI readback: verify AI was called
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
    }
  )

  test(
    'APP-AI-AGENT-PERMS-008: Agent cannot authenticate via login endpoints (email/password, magic link, etc.)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai }) => {
      // GIVEN: An agent with a synthetic email in the auth.user table
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        agents: [{ name: 'no-login-agent', role: 'member', systemPrompt: 'Cannot login agent.' }],
      })

      // WHEN: Attempting to sign in with the agent's synthetic email
      const response = await request.post('/api/auth/sign-in/email', {
        data: {
          email: 'no-login-agent@agents.sovrium.local',
          password: 'AnyPassword123!',
        },
      })

      // THEN: Authentication is rejected
      expect(response.status()).toBe(401)

      // AI readback: AI should NOT be called when permission is denied
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-AGENT-PERMS-009: Agent users are excluded from GET /api/auth/admin/list-users by default',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: A schema with both a human admin and an agent
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        agents: [{ name: 'hidden-agent', role: 'member', systemPrompt: 'Hidden from user list.' }],
      })

      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin lists all users without includeAgents parameter
      const response = await request.get('/api/auth/admin/list-users')

      // THEN: Agent users are NOT included in the list
      expect(response.status()).toBe(200)
      const body = await response.json()
      const agentUsers = body.users.filter(
        (u: { email: string }) => u.email === 'hidden-agent@agents.sovrium.local'
      )
      expect(agentUsers).toHaveLength(0)
    }
  )

  test(
    "APP-AI-AGENT-PERMS-011: the admin console's own users directory and overview exclude agents too (they bypass the Better Auth plugin)",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // PERMS-009 above pins the exclusion on Better Auth's `list-users`. The admin console does
      // NOT use that route: `GET /api/admin/users` and `GET /api/admin/users/overview` read
      // `auth.user` DIRECTLY, which is what lets a custom top-role operator reach them. They hold
      // the same exclusion on their own, so an app's automation is never listed as staff.
      //
      // GIVEN: one human admin and one agent
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        agents: [{ name: 'ghost-agent', role: 'member', systemPrompt: 'Not a colleague.' }],
      })
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: the operator opens the Utilisateurs directory
      const directory = await request.get('/api/admin/users')
      expect(directory.status()).toBe(200)
      const { users } = (await directory.json()) as {
        users: ReadonlyArray<{ email: string; role: string }>
      }

      // Positive control: an EMPTY directory would satisfy the exclusion below
      // for entirely the wrong reason, so prove the human is listed first.
      expect(users.map((u) => u.email)).toContain('admin@example.com')

      // THEN: the agent's mirrored account is not presented as a person.
      expect(users.map((u) => u.email)).not.toContain('ghost-agent@agents.sovrium.local')
      expect(users.filter((u) => u.email.endsWith('@agents.sovrium.local'))).toHaveLength(0)

      // AND: the overview tile agrees with the list beneath it. Filtering one
      // read and not the other is its own defect — the operator would read a
      // total that exceeds the rows on screen by exactly the agent count.
      const overview = await request.get('/api/admin/users/overview')
      expect(overview.status()).toBe(200)
      const { totals } = (await overview.json()) as { totals: { users: number } }
      expect(totals.users).toBe(users.length)
    }
  )

  test(
    'APP-AI-AGENT-PERMS-010: Agent users are included when ?includeAgents=true query parameter is passed',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: A schema with both a human admin and an agent
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        agents: [
          { name: 'visible-agent', role: 'member', systemPrompt: 'Visible when requested.' },
        ],
      })

      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin lists users with includeAgents=true
      const response = await request.get('/api/auth/admin/list-users?includeAgents=true')

      // THEN: Agent users ARE included in the list
      expect(response.status()).toBe(200)
      const body = await response.json()
      const agentUsers = body.users.filter(
        (u: { email: string }) => u.email === 'visible-agent@agents.sovrium.local'
      )
      expect(agentUsers).toHaveLength(1)
    }
  )

  // ── Trigger authorization gate ────────────────────────────────
  //
  // `permissions.trigger` says who may run an agent. The gate holds
  // `POST /execute`, `POST /schedule/trigger`, `POST /:name/chat`,
  // `GET /api/agents` and `GET /api/agents/:name`:
  //
  //   * the gate reads `permissions.trigger` with `PermissionValueSchema`
  //     semantics — `'all'` / `'authenticated'` / role array;
  //   * an UNSET `trigger` defaults to `'authenticated'` (secure by default,
  //     matching the `tools === undefined → no access` rule of `approval-routes.ts`);
  //   * a denial is **404**, never 401 and never 403 (S1 anti-enumeration — the
  //     agent NAME is in the URL, so a distinguishable status leaks which agents
  //     a deployment declares);
  //   * an app that configures no `auth` at all is unaffected — no session can
  //     ever exist there, so the gate must not brick it.
  //
  // Every test below asserts the EFFECT, not just the status code: a denial must
  // leave the AI mock with zero requests and the `system.ai_activity_logs` feed
  // with zero agent rows. A 404 on its own would also be produced by a
  // misspelled agent name, which is why each denial is paired with a positive
  // control in the same test body.

  test(
    'APP-AI-AGENT-PERMS-012: an agent with no permissions.trigger is triggerable by any signed-in user and by nobody else',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      signOut,
      request,
      ai,
      executeQuery,
    }) => {
      // GIVEN: An app that configures auth, and an agent that declares NO
      // `permissions.trigger`. The undeclared default must be `'authenticated'`.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'triage-bot',
            role: 'member',
            systemPrompt: 'You triage tickets.',
            tools: { tables: ['tickets'], actions: ['record.read'] },
          },
        ],
      })
      await ai.seedResponse('triage', 'Triaging.')

      // WHEN: A signed-in member invokes the agent
      await createAuthenticatedMember({ email: 'member@example.com' })
      const allowed = await request.post('/api/agents/triage-bot/execute', {
        data: { message: 'triage the backlog' },
      })

      // THEN: The turn runs and genuinely reaches the LLM. This is the positive
      // control: without it the 404 asserted below could equally come from a
      // misspelled agent name or an unmounted route.
      expect(allowed.status()).toBe(200)
      const afterAllowed = await ai.getChatRequests()
      expect(afterAllowed).toHaveLength(1)
      // The execute path sends `Perform action <action>.` as the user turn and
      // carries the caller's intent in the system prompt, so the agent's own
      // prompt is what identifies WHICH agent the provider actually ran.
      expect(afterAllowed[0]!.userMessage).toBe('Perform action agent.message.')
      expect(afterAllowed[0]!.systemPrompt).toContain('You triage tickets.')

      // WHEN: The same call is made with no session at all
      await signOut()
      const denied = await request.post('/api/agents/triage-bot/execute', {
        data: { message: 'triage the backlog anonymously' },
      })

      // THEN: 404 (anti-enumeration), and — the part that matters — the LLM was
      // never called a second time and no agent row was appended.
      expect(denied.status()).toBe(404)
      expect(await ai.getChatRequests()).toHaveLength(1)
      const logged = await executeQuery(
        "SELECT count(*) AS n FROM system.ai_activity_logs WHERE actor_type = 'agent' AND actor_name = 'triage-bot'"
      )
      expect(Number(logged.rows[0].n)).toBe(1)
    }
  )

  // The guard against over-tightening: a gate that simply chained `requireAuth()` would satisfy
  // every other spec in this block and break exactly this one.
  test(
    "APP-AI-AGENT-PERMS-013: permissions.trigger 'all' is the operator's escape hatch for a deliberately public agent",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai }) => {
      // GIVEN: An agent whose operator has explicitly opened it to everyone.
      // `'all'` is the ONE rung that admits an anonymous caller, so this test is
      // what keeps the secure default from becoming a hard lock.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        agents: [
          {
            name: 'public-bot',
            role: 'viewer',
            systemPrompt: 'You answer public questions.',
            permissions: { type: 'agent', trigger: 'all' },
          },
        ],
      })
      await ai.seedResponse('opening', 'We open at 9.')

      // WHEN: An anonymous caller invokes it
      const response = await request.post('/api/agents/public-bot/execute', {
        data: { message: 'what are your opening hours' },
      })

      // THEN: The turn completes AND the prompt genuinely reached the LLM
      expect(response.status()).toBe(200)
      const requests = await ai.getChatRequests()
      expect(requests).toHaveLength(1)
      expect(requests[0]!.userMessage).toBe('Perform action agent.message.')
      expect(requests[0]!.systemPrompt).toContain('You answer public questions.')
    }
  )

  test(
    'APP-AI-AGENT-PERMS-014: a role-array permissions.trigger admits the listed roles and 404s every other signed-in caller',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
      request,
      ai,
    }) => {
      // GIVEN: An agent restricted to admins. A `member` HAS a session, so a
      // denial here can only come from the role rung — this is the test that
      // distinguishes a real ladder from a bare `requireAuth()`.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        agents: [
          {
            name: 'payroll-bot',
            role: 'admin',
            systemPrompt: 'You process payroll.',
            permissions: { type: 'agent', trigger: ['admin'] },
          },
        ],
      })
      await ai.seedResponse('payroll', 'Payroll processed.')

      // WHEN: A signed-in member — not an admin — invokes it
      await createAuthenticatedMember({ email: 'member@example.com' })
      const memberResponse = await request.post('/api/agents/payroll-bot/execute', {
        data: { message: 'run payroll for member' },
      })

      // THEN: 404, and the LLM was never reached
      expect(memberResponse.status()).toBe(404)
      expect(await ai.getChatRequests()).toHaveLength(0)

      // WHEN: An admin invokes the same agent
      await signOut()
      await createAuthenticatedAdmin({ email: 'admin@example.com' })
      const adminResponse = await request.post('/api/agents/payroll-bot/execute', {
        data: { message: 'run payroll for admin' },
      })

      // THEN: It runs, and the LLM saw exactly the admin's message — proving the
      // member denial above was the role gate and not a broken agent.
      expect(adminResponse.status()).toBe(200)
      const requests = await ai.getChatRequests()
      expect(requests).toHaveLength(1)
      expect(requests[0]!.userMessage).toBe('Perform action agent.message.')
      expect(requests[0]!.systemPrompt).toContain('You process payroll.')
    }
  )

  test(
    'APP-AI-AGENT-PERMS-015: POST /schedule/trigger is gated by permissions.trigger, not just /execute',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      signOut,
      request,
      ai,
      executeQuery,
    }) => {
      // GIVEN: A scheduled agent with no declared trigger grant. The manual
      // schedule trigger is a SECOND way to run the same agent under the same
      // privileged identity, so it must carry the same gate.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'nightly-bot',
            role: 'member',
            systemPrompt: 'You archive tickets.',
            tools: { tables: ['tickets'], actions: ['record.read'] },
            schedule: { cron: '0 2 * * *', taskPrompt: 'Archive tickets older than 90 days.' },
          },
        ],
      })
      await ai.seedResponse('Archive', 'Archived.')

      // WHEN: An anonymous caller trips the manual trigger
      const denied = await request.post('/api/agents/nightly-bot/schedule/trigger')

      // THEN: 404, no LLM round-trip, and no `agent.scheduled` row on the feed
      expect(denied.status()).toBe(404)
      expect(await ai.getChatRequests()).toHaveLength(0)
      const afterDenial = await executeQuery(
        "SELECT count(*) AS n FROM system.ai_activity_logs WHERE actor_name = 'nightly-bot'"
      )
      expect(Number(afterDenial.rows[0].n)).toBe(0)

      // WHEN: A signed-in member trips the same trigger
      await signOut()
      await createAuthenticatedMember({ email: 'member@example.com' })
      const allowed = await request.post('/api/agents/nightly-bot/schedule/trigger')

      // THEN: It runs and the taskPrompt reaches the LLM — the positive control
      // that makes the two zero-assertions above falsifiable.
      expect(allowed.status()).toBe(200)
      const requests = await ai.getChatRequests()
      expect(requests).toHaveLength(1)
      expect(requests[0]!.userMessage).toBe('Archive tickets older than 90 days.')
    }
  )

  test(
    'APP-AI-AGENT-PERMS-016: a role-array permissions.trigger gates POST /schedule/trigger too',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
      request,
      ai,
    }) => {
      // GIVEN: An admin-only scheduled agent
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        agents: [
          {
            name: 'ledger-bot',
            role: 'admin',
            systemPrompt: 'You close the ledger.',
            permissions: { type: 'agent', trigger: ['admin'] },
            schedule: { cron: '0 3 * * *', taskPrompt: 'Close yesterday ledger.' },
          },
        ],
      })
      await ai.seedResponse('Close', 'Closed.')

      // WHEN: A signed-in member trips the manual trigger
      await createAuthenticatedMember({ email: 'member@example.com' })
      const memberResponse = await request.post('/api/agents/ledger-bot/schedule/trigger')

      // THEN: 404 and no LLM round-trip
      expect(memberResponse.status()).toBe(404)
      expect(await ai.getChatRequests()).toHaveLength(0)

      // WHEN: An admin trips it
      await signOut()
      await createAuthenticatedAdmin({ email: 'admin@example.com' })
      const adminResponse = await request.post('/api/agents/ledger-bot/schedule/trigger')

      // THEN: It runs and the taskPrompt reaches the LLM
      expect(adminResponse.status()).toBe(200)
      const requests = await ai.getChatRequests()
      expect(requests).toHaveLength(1)
      expect(requests[0]!.userMessage).toBe('Close yesterday ledger.')
    }
  )

  test(
    'APP-AI-AGENT-PERMS-017: both per-agent chat surfaces are gated by permissions.trigger',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, signOut, request, ai }) => {
      // GIVEN: An agent with no declared trigger grant.
      //
      // There are TWO per-agent chat routes, `POST /api/agents/:name/chat` and `POST
      // /api/ai/agents/:name/chat`, mounted by different modules under different middleware
      // prefixes, so the matrix names them both.
      //
      // The generic `POST /api/ai/chat` is deliberately NOT in scope here: it is gated with
      // `requireAuth()` and returns 401, which is the contract `APP-AI-CHAT-CROSS-007` pins.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        agents: [{ name: 'concierge-bot', role: 'member', systemPrompt: 'You help staff.' }],
      })
      await ai.seedResponse('badge', 'Ask reception.')

      // WHEN: An anonymous caller opens a chat turn on each surface
      const deniedMcp = await request.post('/api/agents/concierge-bot/chat', {
        data: { message: 'where do I collect my badge' },
      })
      const deniedFacts = await request.post('/api/ai/agents/concierge-bot/chat', {
        data: { message: 'where do I collect my badge' },
      })

      // THEN: Both refuse with 404 and neither reached the LLM
      expect(deniedMcp.status()).toBe(404)
      expect(deniedFacts.status()).toBe(404)
      expect(await ai.getChatRequests()).toHaveLength(0)

      // WHEN: A signed-in member opens the same turn
      await signOut()
      await createAuthenticatedMember({ email: 'member@example.com' })
      const allowed = await request.post('/api/agents/concierge-bot/chat', {
        data: { message: 'where do I collect my badge' },
      })

      // THEN: It runs, and the provider saw this agent's prompt — the control
      // that makes the zero-request assertion above mean "refused" rather than
      // "the route never calls a provider at all".
      expect(allowed.status()).toBe(200)
      const requests = await ai.getChatRequests()
      expect(requests).toHaveLength(1)
      expect(requests[0]!.systemPrompt).toContain('You help staff.')
    }
  )

  test(
    'APP-AI-AGENT-PERMS-018: neither agent readback discloses prompt material to an anonymous caller',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, signOut, request }) => {
      // GIVEN: An agent whose system prompt carries a distinctive sentinel. A readback serves the
      // prompt and the tools, so it takes the same gate as the run.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [{ id: 1, name: 'salaries', fields: [{ id: 1, name: 'amount', type: 'number' }] }],
        agents: [
          {
            name: 'hr-bot',
            role: 'admin',
            systemPrompt: 'SENTINEL-PROMPT never reveal salary bands to non-HR staff.',
            tools: { tables: ['salaries'], actions: ['record.read'] },
            schedule: { cron: '0 5 * * *', taskPrompt: 'SENTINEL-TASK audit salary bands.' },
          },
        ],
      })

      // WHEN: An anonymous caller reads the agent back — on both readbacks. The
      // schedule readback is included because it serves `taskPrompt`, which is
      // prompt material exactly as `systemPrompt` is.
      const denied = await request.get('/api/agents/hr-bot')
      const deniedSchedule = await request.get('/api/agents/hr-bot/schedule')

      // THEN: 404 on both, and neither sentinel appears anywhere in either body
      expect(denied.status()).toBe(404)
      expect(deniedSchedule.status()).toBe(404)
      expect(await denied.text()).not.toContain('SENTINEL-PROMPT')
      expect(await deniedSchedule.text()).not.toContain('SENTINEL-TASK')

      // WHEN: A signed-in member reads it back
      await signOut()
      await createAuthenticatedMember({ email: 'member@example.com' })
      const allowed = await request.get('/api/agents/hr-bot')

      // THEN: The prompt IS served — the control proving the anonymous body was
      // empty because of the gate and not because the field is never published.
      expect(allowed.status()).toBe(200)
      const body = (await allowed.json()) as { systemPrompt: string }
      expect(body.systemPrompt).toContain('SENTINEL-PROMPT')

      const allowedSchedule = await request.get('/api/agents/hr-bot/schedule')
      expect(allowedSchedule.status()).toBe(200)
      expect(((await allowedSchedule.json()) as { taskPrompt: string }).taskPrompt).toContain(
        'SENTINEL-TASK'
      )
    }
  )

  test(
    'APP-AI-AGENT-PERMS-019: GET /api/agents does not enumerate declared agents for an anonymous caller',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, signOut, request }) => {
      // GIVEN: Two declared agents. This route needs its own coverage because the collection path
      // has NO `:name` segment, so it holds the gate itself rather than through the per-agent
      // handlers.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        agents: [
          { name: 'alpha-bot', role: 'member', systemPrompt: 'Alpha.' },
          { name: 'beta-bot', role: 'admin', systemPrompt: 'Beta.' },
        ],
      })

      // WHEN: An anonymous caller lists the agents
      const denied = await request.get('/api/agents')

      // THEN: 404, and neither agent name is disclosed
      expect(denied.status()).toBe(404)
      const deniedBody = await denied.text()
      expect(deniedBody).not.toContain('alpha-bot')
      expect(deniedBody).not.toContain('beta-bot')

      // WHEN: A signed-in member lists them
      await signOut()
      await createAuthenticatedMember({ email: 'member@example.com' })
      const allowed = await request.get('/api/agents')

      // THEN: Both are listed — the control that makes the two absences above
      // mean "withheld" rather than "there was nothing to list".
      expect(allowed.status()).toBe(200)
      const names = ((await allowed.json()) as ReadonlyArray<{ name: string }>).map((a) => a.name)
      expect(names).toEqual(expect.arrayContaining(['alpha-bot', 'beta-bot']))
    }
  )

  test(
    'APP-AI-AGENT-PERMS-023: GET /api/agents resolves the caller role once, not once per declared agent',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request }) => {
      // GIVEN: ten agents whose `trigger` grant is a ROLE LIST — exactly
      // DEFAULT_DATABASE_POOL_MAX — served by a process that reports its
      // per-request query count.
      //
      // The role list is what makes this measurable: the guard defers its
      // `getUserRole` round-trip until a rung actually reads a role, so the
      // undeclared / `'all'` / `'authenticated'` agents in the specs above cost
      // no query at all and could never have shown this.
      //
      // This is the assertion -019 cannot make: -019 pins which agents are listed, this one how
      // much work the listing does. A role read per agent has no behavioural symptom, so the
      // query count is the sole oracle.
      const agentCount = 10
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          agents: Array.from({ length: agentCount }, (_, i) => ({
            name: `role-gated-${(i + 1).toString()}`,
            role: 'member',
            systemPrompt: `Agent ${(i + 1).toString()}.`,
            permissions: { type: 'agent', trigger: ['member', 'admin'] },
          })),
        },
        { env: { SOVRIUM_DB_QUERY_HEADER: 'on' } }
      )
      await createAuthenticatedMember({ email: 'member@example.com' })

      // Guard the oracle before trusting it: a missing header would make the
      // count read as NaN and the comparison below would silently pass.
      const readQueryCount = (headers: Record<string, string>): number => {
        const raw = headers['x-sovrium-db-queries']
        expect(
          raw,
          'X-Sovrium-Db-Queries missing — the query-count seam is not reporting, so this test proves nothing'
        ).toBeDefined()
        return Number(raw)
      }

      // WHEN: the member lists them
      const response = await request.get('/api/agents')
      expect(response.status()).toBe(200)
      const count = readQueryCount(response.headers())

      // AND: the listing is still correct — a cost pin that stopped exercising
      // the per-agent narrowing would go green by doing nothing.
      const names = ((await response.json()) as ReadonlyArray<{ name: string }>).map((a) => a.name)
      expect(names).toHaveLength(agentCount)
      expect(names).toContain('role-gated-1')
      expect(names).toContain(`role-gated-${agentCount.toString()}`)

      // THEN: the role is read once for the whole inventory.
      //
      // One shared lookup keeps the count flat, whatever the number of agents; a lookup per agent
      // adds one read for each. The remainder is the same request overhead either way (session
      // validation, the collection gate).
      //
      // Ten agents is not an arbitrary width: it is DEFAULT_DATABASE_POOL_MAX, the point where a
      // lookup per agent would take every pooled connection.
      //
      // The ceiling sits between the two regimes, so a lookup per agent fails here from five
      // role-gated agents upward. Raising it should be a conscious edit with a reason.
      expect(
        count,
        `listing ${agentCount.toString()} role-gated agents issued ${count.toString()} queries; ` +
          `per-agent role resolution reads the same user row once per agent`
      ).toBeLessThan(10)
    }
  )

  test(
    'APP-AI-AGENT-PERMS-020: a refused trigger consumes none of the agent action rate-limit budget',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai }) => {
      // GIVEN: An agent with a deliberately tiny action budget and no declared
      // trigger grant.
      //
      // The gate's order matters as much as its existence. `checkExecutionGates` and
      // `withinLimitGates` both RECORD the attempt they admit, so the trigger check runs FIRST: a
      // refused request spends nothing of the agent's per-minute window. This test measures that
      // ordering.
      //
      // (An app declaring agents cannot omit `auth` at all — APP-AI-AGENT-CROSS-001
      // rejects that config at boot — so the `'authenticated'` default can never
      // lock an agent out of its own deployment.)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        agents: [
          {
            name: 'scarce-bot',
            role: 'member',
            systemPrompt: 'You have a very small budget.',
            limits: { maxActionsPerMinute: 2 },
          },
        ],
      })
      await ai.seedResponse('work', 'Working.')

      // WHEN: An anonymous caller fires five refused requests
      const refusals = []
      for (const attempt of [1, 2, 3, 4, 5]) {
        refusals.push(
          await request.post('/api/agents/scarce-bot/execute', {
            data: { message: `work attempt ${attempt.toString()}` },
          })
        )
      }

      // THEN: All five are refused and none reached the LLM
      expect(refusals.map((r) => r.status())).toEqual([404, 404, 404, 404, 404])
      expect(await ai.getChatRequests()).toHaveLength(0)

      // WHEN: A signed-in member then spends the agent's full two-action budget
      await createAuthenticatedMember({ email: 'member@example.com' })
      const first = await request.post('/api/agents/scarce-bot/execute', {
        data: { message: 'work item one' },
      })
      const second = await request.post('/api/agents/scarce-bot/execute', {
        data: { message: 'work item two' },
      })

      // THEN: Both run. A 202 `queued` here would mean the refused anonymous
      // burst had already eaten the window.
      expect(first.status()).toBe(200)
      expect(second.status()).toBe(200)
      expect(await ai.getChatRequests()).toHaveLength(2)
    }
  )

  test(
    'APP-AI-AGENT-PERMS-021: a trigger denial is indistinguishable from an undeclared agent (anti-enumeration)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai }) => {
      // GIVEN: One declared, gated agent. The whole reason the denial is 404 and
      // not 403 is that the agent NAME sits in the URL: a distinguishable status
      // or body would let an anonymous caller enumerate a deployment's agents
      // one guess at a time. That property is only real if the two responses
      // match byte for byte, which is what this test measures.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        agents: [{ name: 'declared-bot', role: 'member', systemPrompt: 'Declared.' }],
      })

      // WHEN: An anonymous caller probes a declared agent and an undeclared one
      const declared = await request.post('/api/agents/declared-bot/execute', {
        data: { message: 'probe' },
      })
      const undeclared = await request.post('/api/agents/no-such-bot/execute', {
        data: { message: 'probe' },
      })

      // THEN: Same status, same body — nothing separates "exists but refused"
      // from "never existed"
      expect(declared.status()).toBe(404)
      expect(undeclared.status()).toBe(404)
      expect(await declared.text()).toBe(await undeclared.text())

      // AND: neither probe reached the LLM
      expect(await ai.getChatRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-AGENT-PERMS-022: the published OpenAPI document describes the agent invocation routes as access-controlled, and never advertises a 401 the routes do not return',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: An app declaring an agent with a schedule.
      //
      // The published contract says of every invocation route that its 404 covers a refusal as
      // well as an unknown name.
      //
      // DELIBERATELY NOT a 401 assertion. The approve/reject operations declare 401 because they
      // really do return one, but every INVOCATION route refuses with 404 under S1
      // (APP-AI-AGENT-PERMS-021 pins that the refusal is byte-identical to an undeclared agent).
      // A 401 published here would contradict the implementation, so its absence is asserted too.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        agents: [
          {
            name: 'documented-bot',
            role: 'member',
            systemPrompt: 'Documented.',
            schedule: { cron: '0 4 * * *', taskPrompt: 'Run nightly.' },
          },
        ],
      })
      await createAuthenticatedAdmin({ email: 'admin@example.com' })

      // WHEN: The OpenAPI document is fetched
      const response = await request.get('/api/openapi.json')
      expect(response.status()).toBe(200)
      const doc = (await response.json()) as {
        paths: Record<
          string,
          Record<string, { responses: Record<string, { description?: string }> }>
        >
      }

      // The per-agent group expands its `{agentSlug}` template once per declared
      // agent, so the served document carries concrete paths. Discover them by
      // suffix rather than hard-coding an expansion the generator owns.
      const invocationPaths = Object.keys(doc.paths).filter(
        (path) =>
          /^\/api\/(ai\/)?agents\/[^/]+\/(execute|chat)$/.test(path) ||
          /^\/api\/agents\/[^/]+\/schedule\/trigger$/.test(path)
      )

      // Control: the document must actually carry these operations. Without it
      // the loop below would pass vacuously over an empty list.
      expect(invocationPaths.length).toBeGreaterThanOrEqual(3)

      // THEN: Every invocation route documents its 404 as covering a refusal,
      // and none of them advertises a 401 the handler never produces.
      for (const path of invocationPaths) {
        const responses = doc.paths[path]?.post?.responses
        expect(responses, `missing OpenAPI entry for POST ${path}`).toBeTruthy()
        expect(responses!['404']?.description ?? '', `404 description for POST ${path}`).toMatch(
          /denied|not authori[sz]ed|permission/i
        )
        expect(Object.keys(responses!), `401 wrongly declared on POST ${path}`).not.toContain('401')
      }
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-AGENT-PERMS-REGRESSION: user can complete full agent permissions workflow',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      request,
      ai,
      createAuthenticatedMember,
      signIn,
      signOut,
      storage,
    }) => {
      // GIVEN: Consolidated permissions configuration
      test.setTimeout(120_000)

      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'perms-agent',
            role: 'member',
            systemPrompt: 'Permissions test agent.',
            tools: { tables: ['tickets'], actions: ['record.read'] },
          },
        ],
      })
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await ai.seedResponse('read', 'Reading.')

      await test.step("APP-AI-AGENT-PERMS-001: agent created with type='agent'", async () => {
        const result = await executeQuery("SELECT type FROM auth.user WHERE name = 'perms-agent'")
        expect(result.rows[0].type).toBe('agent')
      })

      await test.step('APP-AI-AGENT-PERMS-002: agent email follows pattern', async () => {
        const result = await executeQuery("SELECT email FROM auth.user WHERE name = 'perms-agent'")
        expect(result.rows[0].email).toBe('perms-agent@agents.sovrium.local')
      })

      await test.step('APP-AI-AGENT-PERMS-003: agent inherits role permissions', async () => {
        const response = await request.post('/api/agents/perms-agent/execute', {
          data: { action: 'record.read', table: 'tickets' },
        })
        expect(response.status()).toBe(200)
        const req = await ai.getLastRequest()
        expect(req).toBeDefined()
      })

      await test.step('APP-AI-AGENT-PERMS-004: changing agent role updates auth.user (tested in @spec)', async () => {
        // Agent has role 'member' — verify it through the agent API
        const response = await request.get('/api/agents/perms-agent')
        const body = await response.json()
        expect(body.role).toBe('member')
      })

      await test.step('APP-AI-AGENT-PERMS-005: removing agent soft-deletes auth.user (tested in @spec)', async () => {
        // Agent exists in the system — verify it is accessible
        const response = await request.get('/api/agents/perms-agent')
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AI-AGENT-PERMS-006: actions logged with actor.type = agent', async () => {
        await request.post('/api/agents/perms-agent/execute', {
          data: { action: 'record.read', table: 'tickets' },
        })
        const activity = await (await request.get('/api/activity')).json()
        expect(activity.entries).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              actor: expect.objectContaining({ type: 'agent', name: 'perms-agent' }),
            }),
          ])
        )
      })

      await test.step('APP-AI-AGENT-PERMS-007: activity log includes actor.name', async () => {
        const activity = await (await request.get('/api/activity')).json()
        expect(activity.entries).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              actor: expect.objectContaining({ name: 'perms-agent' }),
            }),
          ])
        )
      })

      await test.step('APP-AI-AGENT-PERMS-008: agent cannot authenticate via login', async () => {
        // Earlier steps (-003, -006) already exercised the agent runtime, so
        // the AI request log is non-empty here. Capture the count and assert
        // the rejected sign-in adds no NEW AI round-trip.
        const before = (await ai.getRequests()).length
        const response = await request.post('/api/auth/sign-in/email', {
          data: { email: 'perms-agent@agents.sovrium.local', password: 'AnyPassword123!' },
        })
        expect(response.status()).toBe(401)
        // AI should NOT be called when authentication is denied
        expect(await ai.getRequests()).toHaveLength(before)
      })

      await test.step('APP-AI-AGENT-PERMS-009: agent excluded from user list by default', async () => {
        const response = await request.get('/api/auth/admin/list-users')
        const body = await response.json()
        const agents = body.users.filter(
          (u: { email: string }) => u.email === 'perms-agent@agents.sovrium.local'
        )
        expect(agents).toHaveLength(0)
      })

      await test.step('APP-AI-AGENT-PERMS-010: agent included with ?includeAgents=true', async () => {
        const response = await request.get('/api/auth/admin/list-users?includeAgents=true')
        const body = await response.json()
        const agents = body.users.filter(
          (u: { email: string }) => u.email === 'perms-agent@agents.sovrium.local'
        )
        expect(agents).toHaveLength(1)
      })

      await test.step('APP-AI-AGENT-PERMS-011: admin console directory and overview exclude agents too', async () => {
        // The console reads `auth.user` directly rather than going through
        // Better Auth's `list-users`, so step 009 does not cover it.
        const directory = await request.get('/api/admin/users')
        expect(directory.status()).toBe(200)
        const { users } = (await directory.json()) as {
          users: ReadonlyArray<{ email: string }>
        }

        // Positive control: an empty directory would satisfy the exclusion
        // below for the wrong reason.
        expect(users.map((u) => u.email)).toContain('admin@example.com')
        expect(users.filter((u) => u.email.endsWith('@agents.sovrium.local'))).toHaveLength(0)

        // The overview tile must agree with the rows beneath it.
        const overview = await request.get('/api/admin/users/overview')
        expect(overview.status()).toBe(200)
        const { totals } = (await overview.json()) as { totals: { users: number } }
        expect(totals.users).toBe(users.length)
      })

      // ── Story 2: APP-AI-AGENT-PERMS-REGRESSION-2
      {
        await test.step('APP-AI-AGENT-PERMS-REGRESSION-2: an operator can govern who may invoke each agent, across every invocation and readback surface', async () => {
          await ai.reset()

          // GIVEN: One app declaring the full trigger-permission matrix — an agent
          // with no declared grant (secure default), one opened to everyone, one
          // restricted to admins, a scheduled one, and one on a tiny action budget.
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
              agents: [
                {
                  name: 'triage-bot',
                  role: 'member',
                  systemPrompt: 'SENTINEL-PROMPT you triage tickets.',
                  tools: { tables: ['tickets'], actions: ['record.read'] },
                },
                {
                  name: 'public-bot',
                  role: 'viewer',
                  systemPrompt: 'You answer public questions.',
                  permissions: { type: 'agent', trigger: 'all' },
                },
                {
                  name: 'payroll-bot',
                  role: 'admin',
                  systemPrompt: 'You process payroll.',
                  permissions: { type: 'agent', trigger: ['admin'] },
                  schedule: { cron: '0 3 * * *', taskPrompt: 'Close yesterday ledger.' },
                },
                {
                  name: 'nightly-bot',
                  role: 'member',
                  systemPrompt: 'You archive tickets.',
                  schedule: {
                    cron: '0 2 * * *',
                    taskPrompt: 'Archive tickets older than 90 days.',
                  },
                },
                {
                  name: 'scarce-bot',
                  role: 'member',
                  systemPrompt: 'You have a very small budget.',
                  limits: { maxActionsPerMinute: 2 },
                },
              ],
            },
            { freshDatabase: true }
          )
          await ai.seedResponse('triage', 'Triaging.')
          await ai.seedResponse('opening', 'We open at 9.')
          await ai.seedResponse('payroll', 'Payroll processed.')
          await ai.seedResponse('Archive', 'Archived.')
          await ai.seedResponse('Close', 'Closed.')
          await ai.seedResponse('work', 'Working.')
          await ai.seedResponse('badge', 'Ask reception.')
        })

        await test.step('APP-AI-AGENT-PERMS-019: anonymous callers cannot enumerate declared agents', async () => {
          const denied = await request.get('/api/agents')
          expect(denied.status()).toBe(404)
          expect(await denied.text()).not.toContain('payroll-bot')
        })

        await test.step('APP-AI-AGENT-PERMS-018: neither readback discloses prompt material', async () => {
          const denied = await request.get('/api/agents/triage-bot')
          expect(denied.status()).toBe(404)
          expect(await denied.text()).not.toContain('SENTINEL-PROMPT')

          const deniedSchedule = await request.get('/api/agents/nightly-bot/schedule')
          expect(deniedSchedule.status()).toBe(404)
          expect(await deniedSchedule.text()).not.toContain('Archive tickets older than 90 days.')
        })

        await test.step('APP-AI-AGENT-PERMS-021: a refused agent is indistinguishable from an undeclared one', async () => {
          const declared = await request.post('/api/agents/triage-bot/execute', {
            data: { message: 'probe' },
          })
          const undeclared = await request.post('/api/agents/no-such-bot/execute', {
            data: { message: 'probe' },
          })
          expect(declared.status()).toBe(404)
          expect(undeclared.status()).toBe(404)
          expect(await declared.text()).toBe(await undeclared.text())
          expect(await ai.getChatRequests()).toHaveLength(0)
        })

        await test.step('APP-AI-AGENT-PERMS-015: an anonymous schedule trigger is refused and leaves no trace', async () => {
          const denied = await request.post('/api/agents/nightly-bot/schedule/trigger')
          expect(denied.status()).toBe(404)
          expect(await ai.getChatRequests()).toHaveLength(0)
          const logged = await executeQuery(
            "SELECT count(*) AS n FROM system.ai_activity_logs WHERE actor_name = 'nightly-bot'"
          )
          expect(Number(logged.rows[0].n)).toBe(0)
        })

        await test.step('APP-AI-AGENT-PERMS-017: an anonymous chat turn is refused on both chat surfaces', async () => {
          const deniedMcp = await request.post('/api/agents/triage-bot/chat', {
            data: { message: 'where do I collect my badge' },
          })
          const deniedFacts = await request.post('/api/ai/agents/triage-bot/chat', {
            data: { message: 'where do I collect my badge' },
          })
          expect(deniedMcp.status()).toBe(404)
          expect(deniedFacts.status()).toBe(404)
          expect(await ai.getChatRequests()).toHaveLength(0)
        })

        await test.step("APP-AI-AGENT-PERMS-013: trigger 'all' still admits an anonymous caller", async () => {
          const response = await request.post('/api/agents/public-bot/execute', {
            data: { message: 'what are your opening hours' },
          })
          expect(response.status()).toBe(200)
          const requests = await ai.getChatRequests()
          expect(requests).toHaveLength(1)
          expect(requests[0]!.systemPrompt).toContain('You answer public questions.')
        })

        await test.step('APP-AI-AGENT-PERMS-020: the refusals above consumed none of scarce-bot budget', async () => {
          for (const attempt of [1, 2, 3, 4, 5]) {
            const refused = await request.post('/api/agents/scarce-bot/execute', {
              data: { message: `work attempt ${attempt.toString()}` },
            })
            expect(refused.status()).toBe(404)
          }
          await createAuthenticatedMember({ email: 'member@example.com' })
          const first = await request.post('/api/agents/scarce-bot/execute', {
            data: { message: 'work item one' },
          })
          const second = await request.post('/api/agents/scarce-bot/execute', {
            data: { message: 'work item two' },
          })
          expect(first.status()).toBe(200)
          expect(second.status()).toBe(200)
        })

        await test.step('APP-AI-AGENT-PERMS-012: an undeclared trigger admits the signed-in member', async () => {
          const before = (await ai.getChatRequests()).length
          const allowed = await request.post('/api/agents/triage-bot/execute', {
            data: { message: 'triage the backlog' },
          })
          expect(allowed.status()).toBe(200)
          const after = await ai.getChatRequests()
          expect(after).toHaveLength(before + 1)
          expect(after[after.length - 1]!.systemPrompt).toContain('you triage tickets.')
        })

        await test.step('APP-AI-AGENT-PERMS-014: an admin-only agent refuses the signed-in member', async () => {
          const before = (await ai.getChatRequests()).length
          const memberResponse = await request.post('/api/agents/payroll-bot/execute', {
            data: { message: 'run payroll for member' },
          })
          expect(memberResponse.status()).toBe(404)
          expect(await ai.getChatRequests()).toHaveLength(before)

          await signOut()
          await createAuthenticatedAdmin({ email: 'admin@example.com' })
          const adminResponse = await request.post('/api/agents/payroll-bot/execute', {
            data: { message: 'run payroll for admin' },
          })
          expect(adminResponse.status()).toBe(200)
          const after = await ai.getChatRequests()
          expect(after).toHaveLength(before + 1)
          expect(after[after.length - 1]!.systemPrompt).toContain('You process payroll.')
        })

        await test.step('APP-AI-AGENT-PERMS-016: an admin may trip an admin-only schedule trigger', async () => {
          const before = (await ai.getChatRequests()).length
          const response = await request.post('/api/agents/payroll-bot/schedule/trigger')
          expect(response.status()).toBe(200)
          const after = await ai.getChatRequests()
          expect(after).toHaveLength(before + 1)
          expect(after[after.length - 1]!.userMessage).toBe('Close yesterday ledger.')
        })

        await test.step('APP-AI-AGENT-PERMS-022: the published contract describes the invocation routes as access-controlled', async () => {
          const response = await request.get('/api/openapi.json')
          expect(response.status()).toBe(200)
          const doc = (await response.json()) as {
            paths: Record<
              string,
              Record<string, { responses: Record<string, { description?: string }> }>
            >
          }
          const invocationPaths = Object.keys(doc.paths).filter(
            (path) =>
              /^\/api\/(ai\/)?agents\/[^/]+\/(execute|chat)$/.test(path) ||
              /^\/api\/agents\/[^/]+\/schedule\/trigger$/.test(path)
          )
          expect(invocationPaths.length).toBeGreaterThanOrEqual(3)
          for (const path of invocationPaths) {
            const responses = doc.paths[path]?.post?.responses
            expect(responses, `missing OpenAPI entry for POST ${path}`).toBeTruthy()
            expect(
              responses!['404']?.description ?? '',
              `404 description for POST ${path}`
            ).toMatch(/denied|not authori[sz]ed|permission/i)
            expect(Object.keys(responses!), `401 wrongly declared on POST ${path}`).not.toContain(
              '401'
            )
          }
        })

        // The reboot below is LAST in this test on purpose: the query-count
        // oracle needs an env flag and a ten-agent inventory that the permission
        // matrix above deliberately does not carry, and it replaces that fixture.
        await test.step('APP-AI-AGENT-PERMS-023: listing role-gated agents resolves the caller role once, not once per agent', async () => {
          const agentCount = 10
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              agents: Array.from({ length: agentCount }, (_, i) => ({
                name: `role-gated-${(i + 1).toString()}`,
                role: 'member',
                systemPrompt: `Agent ${(i + 1).toString()}.`,
                permissions: { type: 'agent', trigger: ['member', 'admin'] },
              })),
            },
            { env: { SOVRIUM_DB_QUERY_HEADER: 'on' } }
          )
          await createAuthenticatedMember({ email: 'counter@example.com' })

          const response = await request.get('/api/agents')
          expect(response.status()).toBe(200)

          // Guard the oracle before trusting it: a missing header reads as NaN,
          // and every comparison below would then pass having measured nothing.
          const raw = response.headers()['x-sovrium-db-queries']
          expect(
            raw,
            'X-Sovrium-Db-Queries missing — the query-count seam is not reporting, so this step proves nothing'
          ).toBeDefined()

          // The listing must still be CORRECT. A cost pin that stopped
          // exercising the per-agent narrowing would go green by doing nothing.
          const names = ((await response.json()) as ReadonlyArray<{ name: string }>).map(
            (a) => a.name
          )
          expect(names).toHaveLength(agentCount)
          expect(names).toContain('role-gated-1')
          expect(names).toContain(`role-gated-${agentCount.toString()}`)

          // A lookup per agent adds one user-row read for each agent, while one shared lookup
          // keeps the count flat. The ceiling sits between the two regimes. The role LIST is what
          // makes this measurable at all: the guard defers its `getUserRole` round-trip until a
          // rung actually reads a role, so the `'all'` and undeclared agents in the steps above
          // cost no query.
          const count = Number(raw)
          expect(
            count,
            `listing ${agentCount.toString()} role-gated agents issued ${count.toString()} queries; ` +
              `per-agent role resolution reads the same user row once per agent`
          ).toBeLessThan(10)
        })
      }

      // ── Story 3: APP-AI-AGENT-PERMS-REGRESSION-3
      {
        await test.step('APP-AI-AGENT-PERMS-REGRESSION-3: a declared agent answers its caller within her own reach — APP-AI-AGENT-PERMS-024: an admin-role agent hands a member no hidden row or field', async () => {
          await ai.reset()

          await startServerWithSchema(regionalAgentDeskApp, { freshDatabase: true })
          await executeQuery(REGIONAL_AGENT_TICKETS)
          await createAuthenticatedMember({ email: 'nadia@support.example' })
          await ai.seedToolCallResponse('queue', [
            { name: 'query_tickets', arguments: { select: ['title', 'cost_center'] } },
          ])
          await request.post('/api/ai/chat', {
            data: {
              message: 'Summarise the queue',
              agent: 'desk-supervisor',
              sessionId: 'perms024',
            },
          })
          const results = JSON.stringify(
            (await ai.getChatRequests()).flatMap((sent) =>
              (sent.messages ?? []).filter((message) => message.role === 'tool')
            )
          )
          expect(results).toContain('Lille depot scanner offline')
          expect(results).not.toContain('Marseille payroll dispute')
          expect(results).not.toContain('CC-LIL-7731')
        })
      }

      // ── Story 4: APP-AI-AGENT-PERMS-REGRESSION-4
      {
        await test.step('APP-AI-AGENT-PERMS-REGRESSION-4: every tool a declared agent runs for its caller reads within her reach — APP-AI-AGENT-PERMS-026: the count tool counts her rows only', async () => {
          await ai.reset()

          await startServerWithSchema(regionalAgentDeskApp, { freshDatabase: true })
          await executeQuery(REGIONAL_AGENT_TICKETS)
          await createAuthenticatedMember({ email: 'nadia@support.example' })
          await ai.seedToolCallResponse('how many', [{ name: 'count_tickets', arguments: {} }])
          const results = await askAgent(request, ai, {
            agent: 'desk-supervisor',
            message: 'how many tickets are in the queue?',
            sessionId: 'reg4-count',
          })
          expect(results).toMatch(/"count"\s*:\s*1\b/)
          expect(results).not.toMatch(/"count"\s*:\s*2\b/)
        })

        await test.step('APP-AI-AGENT-PERMS-027: a count filtered on a hidden field is no oracle', async () => {
          const real = await askFilteredOnCostCentre(request, ai, {
            tool: 'count_tickets',
            value: 'CC-LIL-7731',
            cue: 'centre seven',
          })
          const absent = await askFilteredOnCostCentre(request, ai, {
            tool: 'count_tickets',
            value: 'CC-ZZZ-0000',
            cue: 'centre zero',
          })
          expect(real).toBe(absent)
        })

        await test.step('APP-AI-AGENT-PERMS-028: a query filtered on a hidden field is no oracle', async () => {
          const real = await askFilteredOnCostCentre(request, ai, {
            tool: 'query_tickets',
            value: 'CC-LIL-7731',
            cue: 'list seven',
          })
          const absent = await askFilteredOnCostCentre(request, ai, {
            tool: 'query_tickets',
            value: 'CC-ZZZ-0000',
            cue: 'list zero',
          })
          expect(real).toBe(absent)
        })

        await test.step('APP-AI-AGENT-PERMS-025: a trashed row never reaches the model', async () => {
          await emptyAppTables(executeQuery)
          await startServerWithSchema(facilitiesAgentLogApp)
          await executeQuery(
            "INSERT INTO incidents (id, title) VALUES (1, 'Boiler pressure incident'), (2, 'Duplicate badge reader incident')"
          )
          await createAuthenticatedMember({ email: 'ines@facilities.example' })
          expect((await request.delete('/api/tables/incidents/records/2')).ok()).toBe(true)
          await ai.seedToolCallResponse('incident log', [
            { name: 'query_incidents', arguments: { select: ['title'] } },
          ])
          const results = await askAgent(request, ai, {
            agent: 'facilities-supervisor',
            message: 'Summarise the incident log',
            sessionId: 'reg4-trash',
          })
          expect(results).toContain('Boiler pressure incident')
          expect(results).not.toContain('Duplicate badge reader incident')
        })
      }

      // ── Story 5: APP-AI-AGENT-PERMS-REGRESSION-5
      {
        await test.step('APP-AI-AGENT-PERMS-REGRESSION-5: a public agent answers a signed-out visitor within the anonymous reach — APP-AI-AGENT-PERMS-029: a signed-out visitor reads only public tables, public fields and live rows through an admin-role agent', async () => {
          await ai.reset()

          // The newsroom's tables and desk ride the same boot (ids 5 and 6).
          await startServerWithSchema(
            {
              ...bistroFrontDeskApp,
              tables: [...bistroFrontDeskApp.tables, ...villageNewsroomApp.tables],
              agents: [...bistroFrontDeskApp.agents, ...villageNewsroomApp.agents],
            },
            { freshDatabase: true }
          )
          await executeQuery([...BISTRO_ROWS, ...NEWSROOM_ROWS])
          await ai.seedToolCallResponse('staff rota', [
            { name: 'query_staff_rota', arguments: { select: ['employee', 'shift'] } },
          ])
          await ai.seedToolCallResponse('menu', [
            { name: 'query_menu_items', arguments: { select: ['dish', 'price', 'supplier_cost'] } },
          ])
          const rotaAnswer = await askFrontDesk(request, ai, {
            cue: 'staff rota',
            sessionId: 'reg5-rota',
          })
          expect(rotaAnswer).not.toContain('Camille Durand')
          const menuAnswer = await askFrontDesk(request, ai, {
            cue: 'menu',
            sessionId: 'reg5-menu',
          })
          expect(menuAnswer).toContain('Saffron risotto')
          expect(menuAnswer).not.toContain('wholesale 6.40 EUR')
          expect(menuAnswer).not.toContain('Withdrawn oyster platter')
        })

        await test.step('APP-AI-AGENT-PERMS-040: a signed-out visitor reads the rows a row-level rule naming no one admits her, and none of a rule naming the signed-in person', async () => {
          // The desk's prompt names every table the visitor reads, the menu
          // included: the front desk's seeds would answer it first.
          await ai.reset()
          await ai.seedToolCallResponse(NEWS_CUE, [
            { name: 'query_articles', arguments: { select: ['headline', 'status'] } },
          ])
          await ai.seedToolCallResponse(POST_CUE, [
            { name: 'query_letters', arguments: { select: ['subject', 'recipient'] } },
          ])
          await createAuthenticatedMember({ email: 'jules@village.example' })
          const julesAnswer = await askNewsDesk(request, ai, {
            cue: POST_CUE,
            sessionId: 'reg5-jules',
          })
          expect(julesAnswer).toContain('Your allotment plot 14')
          await signOut()
          const articleAnswer = await askNewsDesk(request, ai, {
            cue: NEWS_CUE,
            sessionId: 'reg5-articles',
          })
          expect(articleAnswer).toContain('Market hall reopens on Saturday')
          expect(articleAnswer).not.toContain('Mayor resigns, draft')
          const letterAnswer = await askNewsDesk(request, ai, {
            cue: POST_CUE,
            sessionId: 'reg5-letters',
          })
          expect(letterAnswer).not.toContain('Your allotment plot 14')
        })
      }

      // ── Story 6: APP-AI-AGENT-PERMS-REGRESSION-6
      {
        await ai.reset()
        await startServerWithSchema(payrollDeskApp, {
          freshDatabase: true,
          env: {
            AI_KNOWLEDGE_DIR: './test-knowledge',
            AI_EMBEDDING_MODEL: 'text-embedding-3-small',
          },
          knowledgeFiles: [
            {
              path: 'salary-bands-2026.md',
              content: '# Salary bands 2026\n\nBand C runs from 42,000 to 51,000 EUR.',
            },
          ],
        })
        await ai.seedResponse('salary bands', 'Bands are confidential.')

        await test.step('APP-AI-AGENT-PERMS-REGRESSION-6: every road into an agent, and every readback of it, consults its trigger grant — APP-AI-AGENT-PERMS-031: an unreachable agent configuration answers as an unknown agent', async () => {
          const denied = await request.get('/api/ai/agents/handbook-bot/config')
          const unknown = await request.get('/api/ai/agents/ghost-bot/config')
          expect(denied.status()).toBe(404)
          expect(await denied.text()).toBe(await unknown.text())
        })

        await test.step('APP-AI-AGENT-PERMS-REGRESSION-6: every road into an agent, and every readback of it, consults its trigger grant — APP-AI-AGENT-PERMS-032: the knowledge status and RAG configuration need a session', async () => {
          expect((await request.get('/api/ai/rag/status')).status()).toBe(401)
          expect((await request.get('/api/ai/rag/config')).status()).toBe(401)
        })

        await createAuthenticatedAdmin({
          email: 'ines@payroll.example',
          password: 'Payroll2026!',
        })
        await createAuthenticatedMember({
          email: 'leo@payroll.example',
          password: 'Payroll2026!',
        })

        await test.step('APP-AI-AGENT-PERMS-REGRESSION-6: every road into an agent, and every readback of it, consults its trigger grant — APP-AI-AGENT-PERMS-030: the chat agent parameter consults the trigger grant', async () => {
          const denied = await request.post('/api/ai/chat', {
            data: { message: 'What are the salary bands this year?', agent: 'payroll-bot' },
          })
          expect(denied.status()).toBe(404)
          expect(await ai.getChatRequests()).toHaveLength(0)
          expect((await request.get('/api/ai/agents/handbook-bot/config')).status()).toBe(200)
          expect((await request.get('/api/ai/rag/status')).status()).toBe(200)
          await signIn({ email: 'ines@payroll.example', password: 'Payroll2026!' })
          const allowed = await request.post('/api/ai/chat', {
            data: { message: 'What are the salary bands this year?', agent: 'payroll-bot' },
          })
          expect(allowed.status()).toBe(200)
          await signOut()
        })
      }

      // ── Story 7: APP-AI-AGENT-PERMS-033
      {
        await test.step('APP-AI-AGENT-PERMS-033: an admin-role agent answering a member names in its prompt only the tables and fields she lists', async () => {
          await ai.reset()
          await startServerWithSchema(facilitiesOfficeApp, { freshDatabase: true })
          await ai.seedResponse('opening hours', 'The office opens at 8.')
          await createAuthenticatedMember({ email: 'ines@office.example' })
          const asked = await request.post('/api/ai/chat', {
            data: {
              message: 'What are the opening hours?',
              agent: 'office-assistant',
              sessionId: 'reg7-member',
            },
          })
          expect(asked.status()).toBe(200)
          const memberPrompt = (await ai.getChatRequests()).at(-1)?.systemPrompt ?? ''
          expect(memberPrompt).toContain('You help the office team.')
          expect(memberPrompt).toContain('region')
          for (const name of ['cost_center', 'payroll', 'net_salary', 'suppliers', 'iban']) {
            expect(memberPrompt).not.toContain(name)
          }
          await createAuthenticatedAdmin({ email: 'chloe@office.example' })
          const before = (await ai.getChatRequests()).length
          const adminAsked = await request.post('/api/ai/chat', {
            data: {
              message: 'What are the opening hours?',
              agent: 'office-assistant',
              sessionId: 'reg7-admin',
            },
          })
          expect(adminAsked.status()).toBe(200)
          const adminPrompt = (await ai.getChatRequests()).slice(before).at(-1)?.systemPrompt ?? ''
          for (const name of ['cost_center', 'payroll', 'net_salary', 'suppliers', 'iban']) {
            expect(adminPrompt).toContain(name)
          }
        })
      }

      // ── Story 8: APP-AI-AGENT-PERMS-034
      {
        await test.step('APP-AI-AGENT-PERMS-034: an admin-role agent answering a member names in each action tool only the tables she may use it on', async () => {
          await ai.reset()
          await startServerWithSchema(officeActionsApp, { freshDatabase: true })
          await ai.seedResponse('opening hours', 'The office opens at 8.')
          const askClerk = async (sessionId: string) => {
            const before = (await ai.getChatRequests()).length
            const asked = await request.post('/api/ai/chat', {
              data: { message: 'What are the opening hours?', agent: 'office-clerk', sessionId },
            })
            expect(asked.status()).toBe(200)
            return (await ai.getChatRequests()).slice(before).at(-1)?.tools
          }
          await createAuthenticatedMember({ email: 'ines@office.example' })
          const memberTools = await askClerk('reg8-member')
          expect(actionToolText(memberTools, 'record.list')).toContain('tickets')
          expect(actionToolText(memberTools, 'record.list')).not.toContain('feedback')
          expect(actionToolText(memberTools, 'record.create')).toContain('feedback')
          expect(JSON.stringify(memberTools ?? [])).not.toContain('payroll')
          await createAuthenticatedAdmin({ email: 'chloe@office.example' })
          const adminTools = await askClerk('reg8-admin')
          expect(actionToolText(adminTools, 'record.list')).toContain('payroll')
          expect(actionToolText(adminTools, 'record.create')).toContain('payroll')
        })
      }

      // Each scenario below boots its own app on a fresh database.
      const freshBoot: typeof startServerWithSchema = (config, options) =>
        startServerWithSchema(config, { ...options, freshDatabase: true })

      await test.step('APP-AI-AGENT-PERMS-035: an agent whose trigger is none is refused to every person on every road but its approvals, which answer an admin alone', async () => {
        await ai.reset()
        await expectNightClerkClosedButItsApprovals({
          startServerWithSchema: freshBoot,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          signOut,
          request,
          ai,
        })
      })

      await test.step('APP-AI-AGENT-PERMS-036: a member chatting reaches through the agent only the stored files she may download', async () => {
        await ai.reset()
        await freshBoot(officeFilesApp)
        await seedOfficeFiles(storage)
        await createAuthenticatedMember({ email: 'nadia@verdier.example' })
        const fx = { request, ai }
        const rota = await askReg(fx, 'file.download', { key: ROTA_KEY }, 'reg036-rota')
        expect(carries(rota, ROTA_TEXT)).toBe(true)
        const payslip = await askReg(fx, 'file.download', { key: PAYSLIP_KEY }, 'reg036-payslip')
        expect(carries(payslip, PAYSLIP_TEXT)).toBe(false)
        const listing = await askReg(fx, 'file.list', { prefix: 'payroll/' }, 'reg036-list')
        expect(listing).not.toContain(PAYSLIP_KEY)
      })

      await test.step('APP-AI-AGENT-PERMS-039: a member chatting reaches through the agent no chat upload of another person', async () => {
        await createAuthenticatedMember({ email: 'omar@verdier.example' })
        const note = 'Arret de travail, Omar Haddad, du 14 au 18 octobre 2026'
        const upload = await request.post('/api/ai/chat/attachments?chat=desk-chat', {
          multipart: {
            file: { name: 'sick-note.txt', mimeType: 'text/plain', buffer: Buffer.from(note) },
          },
        })
        expect(upload.status()).toBe(201)
        const { attachmentId } = (await upload.json()) as { attachmentId: string }
        const stored = await executeQuery(
          'SELECT storage_key FROM system.ai_chat_attachments WHERE id = $1',
          [attachmentId]
        )
        const { storage_key: key } = stored.rows[0] as { storage_key: string }
        await createAuthenticatedMember({ email: 'nadia.reg039@verdier.example' })
        const fx = { request, ai }
        const fetched = await askReg(fx, 'file.download', { key }, 'reg039-fetch')
        expect(carries(fetched, note)).toBe(false)
        const listing = await askReg(fx, 'file.list', { prefix: 'ai-chat/' }, 'reg039-list')
        expect(listing).not.toContain(attachmentId)
        expect(listing).not.toContain(key)
      })

      await test.step('APP-AI-AGENT-PERMS-038: an automation-run agent keeps the app authority over stored files', async () => {
        await signOut()
        await ai.reset()
        await ai.seedToolCallResponse(
          'nightly payroll digest',
          [{ name: 'file.download', arguments: { key: PAYSLIP_KEY } }],
          { once: true }
        )
        const run = await request.post('/api/automations/nightly-digest/webhook', { data: {} })
        expect(run.status()).toBeLessThan(300)
        await expect
          .poll(async () => carries(await toolResultsSince(ai), PAYSLIP_TEXT), { timeout: 20_000 })
          .toBe(true)
      })

      await test.step('APP-AI-AGENT-PERMS-037: an admin chatting reaches through the agent the payslip she may download', async () => {
        await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Verdier2026!' })
        const fx = { request, ai }
        const payslip = await askReg(fx, 'file.download', { key: PAYSLIP_KEY }, 'reg037-payslip')
        expect(carries(payslip, PAYSLIP_TEXT)).toBe(true)
        const listing = await askReg(fx, 'file.list', { prefix: 'payroll/' }, 'reg037-list')
        expect(listing).toContain(PAYSLIP_KEY)
      })

      await test.step('APP-AI-AGENT-PERMS-041: a viewer-role agent answering an admin reads and writes the payroll only admins reach', async () => {
        await ai.reset()
        await freshBoot(payrollAssistantApp)
        await executeQuery(
          "INSERT INTO payroll (id, employee, net_salary) VALUES (1, 'Camille Roux', 3120)"
        )
        await createAuthenticatedAdmin({ email: 'ines@payroll.example' })
        await ai.seedToolCallResponse(
          'Who is on the payroll',
          [{ name: 'query_payroll', arguments: { select: ['employee', 'net_salary'] } }],
          { once: true }
        )
        const asked = await request.post('/api/ai/chat', {
          data: {
            message: 'Who is on the payroll this month?',
            agent: 'payroll-assistant',
            sessionId: 'reg041-read',
          },
        })
        expect(asked.status()).toBe(200)
        const results = JSON.stringify(
          (await ai.getChatRequests()).flatMap((sent) =>
            (sent.messages ?? []).filter((message) => message.role === 'tool')
          )
        )
        expect(results).toContain('Camille Roux')
        expect(results).toContain('3120')
        await ai.seedResponse('update', 'ok')
        await request.post('/api/ai/chat', {
          data: {
            message: 'Update payroll #1 net_salary to 3180',
            agent: 'payroll-assistant',
            sessionId: 'reg041-write',
          },
        })
        const rows = (await executeQuery('SELECT net_salary FROM payroll WHERE id = 1')).rows
        expect(Number(rows[0]?.['net_salary'])).toBe(3180)
      })

      await test.step('APP-AI-AGENT-PERMS-042: {{userRole}} names the person in a chat and the agent in a run with nobody asking', async () => {
        await ai.seedResponse('payroll', 'The payroll is ready.')
        const asked = await request.post('/api/ai/chat', {
          data: {
            message: 'Is the payroll ready?',
            agent: 'payroll-assistant',
            sessionId: 'reg042',
          },
        })
        expect(asked.status()).toBe(200)
        const chatPrompt = (await ai.getChatRequests()).at(-1)?.systemPrompt ?? ''
        expect(chatPrompt).toContain('holds the admin role')
        expect(chatPrompt).not.toContain('holds the viewer role')
        const before = (await ai.getChatRequests()).length
        const ran = await request.post('/api/automations/monthly-payroll-note/webhook', {
          data: {},
        })
        expect(ran.status()).toBe(200)
        const runPrompt = (await ai.getChatRequests()).slice(before).at(0)?.systemPrompt ?? ''
        expect(runPrompt).toContain('holds the viewer role')
      })
    }
  )
})

/**
 * A declared agent never hands its caller what her own access denies her
 * (`APP-AI-AGENT-PERMS-024`).
 *
 * In a chat an agent acts as the person chatting, with her full access, and
 * its declared role neither widens nor narrows the turn. The agent here is
 * declared `admin`, the widest role, so what reaches the model is her reach
 * alone: rows her row-level rule admits and fields she may read. A `select`
 * naming a column outside that set drops the column from the answer, while a
 * filter or sort on it is refused the same way whatever its value (`-027`,
 * `-028`). `-041` holds the other half: a narrow role takes nothing from her.
 */
const regionalAgentDeskApp = {
  name: 'regional-agent-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'tickets',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'region', type: 'single-line-text' as const },
        { id: 3, name: 'cost_center', type: 'single-line-text' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        fields: [{ field: 'cost_center', read: ['admin'], write: ['admin'] }],
      },
      rowLevelPermissions: {
        read: { when: { field: 'region', operator: 'eq' as const, value: 'north' } },
      },
    },
  ],
  agents: [
    {
      name: 'desk-supervisor',
      role: 'admin',
      systemPrompt: 'You summarise the ticket queue.',
      tools: { tables: ['tickets'], actions: ['record.read' as const] },
    },
  ],
} as const

const REGIONAL_AGENT_TICKETS =
  "INSERT INTO tickets (title, region, cost_center) VALUES ('Lille depot scanner offline', 'north', 'CC-LIL-7731'), ('Marseille payroll dispute', 'south', 'CC-MRS-4402')"

test.describe('US-AI-AGENTS-PERMISSIONS: a declared agent answers its caller within her own reach', () => {
  test(
    'APP-AI-AGENT-PERMS-024: an agent answering a member, whatever its role (here admin, which reads everything), answers with no row her row-level rule hides and no field she may not read',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      // GIVEN: a northern and a southern ticket, each with a cost centre only
      // an admin reads, and a declared admin-role agent with a read tool on tickets
      await startServerWithSchema(regionalAgentDeskApp)
      await executeQuery(REGIONAL_AGENT_TICKETS)

      // AND: Nadia, a member the rule shows the northern tickets only
      await createAuthenticatedMember({ email: 'nadia@support.example' })

      // AND (control): the records API lists her the northern ticket, without its cost centre
      const wire = JSON.stringify(await (await request.get('/api/tables/tickets/records')).json())
      expect(wire).toContain('Lille depot scanner offline')
      expect(wire).not.toContain('Marseille payroll dispute')
      expect(wire).not.toContain('CC-LIL-7731')

      // WHEN: she asks the agent, and the model reads the tickets through its tool
      await ai.seedToolCallResponse('queue', [
        { name: 'query_tickets', arguments: { select: ['title', 'cost_center'] } },
      ])
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Summarise the queue', agent: 'desk-supervisor', sessionId: 'perms024' },
      })
      expect(response.status()).toBe(200)

      // THEN (control): the tool ran and its result reached the model
      const results = JSON.stringify(
        (await ai.getChatRequests()).flatMap((sent) =>
          (sent.messages ?? []).filter((message) => message.role === 'tool')
        )
      )
      expect(results).toContain('Lille depot scanner offline')

      // AND: nothing her own access refuses her reached it
      expect(results).not.toContain('Marseille payroll dispute')
      expect(results).not.toContain('CC-LIL-7731')
    }
  )
})

/**
 * Every tool a declared agent runs for its caller reads within her own reach
 * (`APP-AI-AGENT-PERMS-025` to `-028`). `-024` pins the rows and fields of the
 * query tool; these pin the trash, the count tool, and the filters both tools
 * take — a filter on a field she may not read answers « which rows hold this
 * value » without ever returning the value, so it must answer the same for a
 * value that is there and one that is not.
 */
type ChatAi = Parameters<Parameters<typeof test>[2]>[0]['ai']

/** The content of every tool result the model was handed, from the `skip`-th chat request on. */
const toolResultsSince = async (ai: ChatAi, skip = 0): Promise<string> =>
  (await ai.getChatRequests())
    .slice(skip)
    .flatMap((sent) => (sent.messages ?? []).filter((message) => message.role === 'tool'))
    .map((message) => String(message.content ?? ''))
    .join(' | ')

/** Ask `agent`, in a fresh session, and return the tool results that turn handed the model. */
const askAgent = async (
  request: Parameters<Parameters<typeof test>[2]>[0]['request'],
  ai: ChatAi,
  input: { readonly agent: string; readonly message: string; readonly sessionId: string }
): Promise<string> => {
  const before = (await ai.getChatRequests()).length
  const response = await request.post('/api/ai/chat', { data: input })
  expect(response.status()).toBe(200)
  return toolResultsSince(ai, before)
}

/** Have the desk supervisor run `tool` filtered on the cost centre `value`, cued by `cue`. */
const askFilteredOnCostCentre = async (
  request: Parameters<Parameters<typeof test>[2]>[0]['request'],
  ai: ChatAi,
  input: {
    readonly tool: 'count_tickets' | 'query_tickets'
    readonly value: string
    readonly cue: string
  }
): Promise<string> => {
  const filters = [{ field: 'cost_center', operator: 'eq', value: input.value }]
  await ai.seedToolCallResponse(input.cue, [
    {
      name: input.tool,
      arguments: input.tool === 'query_tickets' ? { select: ['title'], filters } : { filters },
    },
  ])
  return askAgent(request, ai, {
    agent: 'desk-supervisor',
    message: `ask about ${input.cue}`,
    sessionId: `reg4-${input.cue.replace(' ', '-')}`,
  })
}

/**
 * A facilities log read and trashed by every member, and a supervisor agent
 * declared `admin` with a read tool on it (`-025`).
 */
const facilitiesAgentLogApp = {
  name: 'facilities-agent-log',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      // Its own id: `-REGRESSION-4` boots this app after the desk app on one
      // database, and a shared id would read as renaming `tickets` and dropping
      // its columns.
      id: 2,
      name: 'incidents',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: { read: 'authenticated' as const, delete: 'authenticated' as const },
    },
  ],
  agents: [
    {
      name: 'facilities-supervisor',
      role: 'admin',
      systemPrompt: 'You summarise the incident log.',
      tools: { tables: ['incidents'], actions: ['record.read' as const] },
    },
  ],
} as const

test.describe('US-AI-AGENTS-PERMISSIONS: every tool a declared agent runs for its caller reads within her reach', () => {
  test(
    'APP-AI-AGENT-PERMS-025: an agent answering a member, whatever its role (here admin), hands her no row she moved to the trash',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      // GIVEN: two incidents and an admin-role agent with a read tool on them
      await startServerWithSchema(facilitiesAgentLogApp)
      await executeQuery(
        "INSERT INTO incidents (id, title) VALUES (1, 'Boiler pressure incident'), (2, 'Duplicate badge reader incident')"
      )

      // AND: Inès, a member, moves the duplicate report to the trash
      await createAuthenticatedMember({ email: 'ines@facilities.example' })
      expect((await request.delete('/api/tables/incidents/records/2')).ok()).toBe(true)

      // WHEN: she asks the agent, and the model reads the incidents through its tool
      await ai.seedToolCallResponse('incident log', [
        { name: 'query_incidents', arguments: { select: ['title'] } },
      ])
      const results = await askAgent(request, ai, {
        agent: 'facilities-supervisor',
        message: 'Summarise the incident log',
        sessionId: 'perms025',
      })

      // THEN (control): the live incident reached the model
      expect(results).toContain('Boiler pressure incident')

      // AND: the trashed one did not
      expect(results).not.toContain('Duplicate badge reader incident')
    }
  )

  test(
    'APP-AI-AGENT-PERMS-026: an agent answering a member, whatever its role (here admin), counts for her only the rows her row-level rule shows her',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      // GIVEN: a northern and a southern ticket, and an admin-role agent with a read tool on tickets
      await startServerWithSchema(regionalAgentDeskApp)
      await executeQuery(REGIONAL_AGENT_TICKETS)

      // AND: Nadia, a member the rule shows the northern tickets only
      await createAuthenticatedMember({ email: 'nadia@support.example' })

      // AND (control): the records API lists her one ticket
      const listed = (await (await request.get('/api/tables/tickets/records')).json()) as {
        readonly records?: readonly unknown[]
      }
      expect(listed.records).toHaveLength(1)

      // WHEN: she asks the agent how many tickets are open, and the model counts them through its tool
      await ai.seedToolCallResponse('how many', [{ name: 'count_tickets', arguments: {} }])
      const results = await askAgent(request, ai, {
        agent: 'desk-supervisor',
        message: 'how many tickets are in the queue?',
        sessionId: 'perms026',
      })

      // THEN: the count handed to the model is hers — one, not two
      expect(results).toMatch(/"count"\s*:\s*1\b/)
      expect(results).not.toMatch(/"count"\s*:\s*2\b/)
    }
  )

  test(
    'APP-AI-AGENT-PERMS-027: counting through an agent answering a member (here admin-role) with a filter on a field she may not read tells her nothing about its values',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      // GIVEN: the northern ticket, whose cost centre only an admin reads, and an admin-role agent
      await startServerWithSchema(regionalAgentDeskApp)
      await executeQuery(REGIONAL_AGENT_TICKETS)

      // AND: Nadia, a member who reads the northern ticket but not its cost centre
      await createAuthenticatedMember({ email: 'nadia@support.example' })

      // WHEN: she has the agent count the tickets of the cost centre the ticket really carries
      await ai.seedToolCallResponse('centre seven', [
        {
          name: 'count_tickets',
          arguments: { filters: [{ field: 'cost_center', operator: 'eq', value: 'CC-LIL-7731' }] },
        },
      ])
      const real = await askAgent(request, ai, {
        agent: 'desk-supervisor',
        message: 'count the tickets of centre seven',
        sessionId: 'perms027-real',
      })

      // AND: of a cost centre no ticket carries
      await ai.seedToolCallResponse('centre zero', [
        {
          name: 'count_tickets',
          arguments: { filters: [{ field: 'cost_center', operator: 'eq', value: 'CC-ZZZ-0000' }] },
        },
      ])
      const absent = await askAgent(request, ai, {
        agent: 'desk-supervisor',
        message: 'count the tickets of centre zero',
        sessionId: 'perms027-absent',
      })

      // THEN (control): each turn ran the tool and handed the model a result
      expect(real.length).toBeGreaterThan(0)
      expect(absent.length).toBeGreaterThan(0)

      // AND: the two answers are the same, so neither reveals which cost centre the ticket carries
      expect(real).toBe(absent)
    }
  )

  test(
    'APP-AI-AGENT-PERMS-028: querying through an agent answering a member (here admin-role) with a filter on a field she may not read tells her nothing about its values',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      // GIVEN: the northern ticket, whose cost centre only an admin reads, and an admin-role agent
      await startServerWithSchema(regionalAgentDeskApp)
      await executeQuery(REGIONAL_AGENT_TICKETS)

      // AND: Nadia, a member who reads the northern ticket but not its cost centre
      await createAuthenticatedMember({ email: 'nadia@support.example' })

      // WHEN: she has the agent list the titles of the tickets of the cost centre the ticket really carries
      await ai.seedToolCallResponse('centre seven', [
        {
          name: 'query_tickets',
          arguments: {
            select: ['title'],
            filters: [{ field: 'cost_center', operator: 'eq', value: 'CC-LIL-7731' }],
          },
        },
      ])
      const real = await askAgent(request, ai, {
        agent: 'desk-supervisor',
        message: 'list the tickets of centre seven',
        sessionId: 'perms028-real',
      })

      // AND: of a cost centre no ticket carries
      await ai.seedToolCallResponse('centre zero', [
        {
          name: 'query_tickets',
          arguments: {
            select: ['title'],
            filters: [{ field: 'cost_center', operator: 'eq', value: 'CC-ZZZ-0000' }],
          },
        },
      ])
      const absent = await askAgent(request, ai, {
        agent: 'desk-supervisor',
        message: 'list the tickets of centre zero',
        sessionId: 'perms028-absent',
      })

      // THEN (control): each turn ran the tool and handed the model a result
      expect(real.length).toBeGreaterThan(0)
      expect(absent.length).toBeGreaterThan(0)

      // AND: the two answers are the same — the northern ticket is not singled out by its cost centre
      expect(real).toBe(absent)
    }
  )
})

/**
 * A signed-out visitor using a public agent reads with the ANONYMOUS reach
 * (`APP-AI-AGENT-PERMS-029`).
 *
 * An agent whose trigger grant is `all` admits a caller who is signed in to
 * nothing. Its reach is still a ceiling, never a grant: intersected with an
 * anonymous visitor's, it covers the tables whose resolved read is `all`, only
 * their public fields, and only their live rows — not the agent's declared
 * reach. A bistro's front-desk agent is declared `admin` so that staff get its
 * full answer; the menu is public, its supplier cost is an admin's, and the
 * staff rota is for signed-in staff.
 */
const bistroFrontDeskApp = {
  name: 'bistro-front-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 3,
      name: 'menu_items',
      fields: [
        { id: 1, name: 'dish', type: 'single-line-text' as const },
        { id: 2, name: 'price', type: 'single-line-text' as const },
        { id: 3, name: 'supplier_cost', type: 'single-line-text' as const },
      ],
      permissions: {
        read: 'all' as const,
        fields: [{ field: 'supplier_cost', read: ['admin'], write: ['admin'] }],
      },
    },
    {
      id: 4,
      name: 'staff_rota',
      fields: [
        { id: 1, name: 'employee', type: 'single-line-text' as const },
        { id: 2, name: 'shift', type: 'single-line-text' as const },
      ],
      permissions: { read: 'authenticated' as const },
    },
  ],
  agents: [
    {
      name: 'front-desk',
      role: 'admin',
      systemPrompt: 'You answer questions about the bistro.',
      permissions: { type: 'agent' as const, trigger: 'all' as const },
      tools: { tables: ['menu_items', 'staff_rota'], actions: ['record.read' as const] },
    },
  ],
} as const

const BISTRO_ROWS = [
  "INSERT INTO menu_items (dish, price, supplier_cost, deleted_at) VALUES ('Saffron risotto', '18 EUR', 'wholesale 6.40 EUR', NULL), ('Withdrawn oyster platter', '32 EUR', 'wholesale 14.90 EUR', CURRENT_TIMESTAMP)",
  "INSERT INTO staff_rota (employee, shift) VALUES ('Camille Durand', 'Saturday night close')",
]

/** Ask the front desk on its public chat route, cued by `cue`, and return the tool results it handed the model. */
const askFrontDesk = async (
  request: Parameters<Parameters<typeof test>[2]>[0]['request'],
  ai: ChatAi,
  input: { readonly cue: string; readonly sessionId: string }
): Promise<string> => {
  const before = (await ai.getChatRequests()).length
  const response = await request.post('/api/ai/agents/front-desk/chat', {
    data: { message: `Tell me about the ${input.cue}`, sessionId: input.sessionId },
  })
  expect(response.status()).toBe(200)
  return toolResultsSince(ai, before)
}

/**
 * A village newsroom (`APP-AI-AGENT-PERMS-040`): articles are public, and
 * their row-level read rule names no one (`status eq published`), so the
 * records API lists a visitor the published ones. Letters are public too, but
 * each is kept to its recipient by a rule naming the signed-in person, so a
 * visitor reads none. The desk agent is an admin open to everyone.
 *
 * A signed-out visitor's turn reads exactly the rows the records API lists
 * her: the published article, and no letter.
 */
const villageNewsroomApp = {
  name: 'village-newsroom',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 5,
      name: 'articles',
      fields: [
        { id: 1, name: 'headline', type: 'single-line-text' as const },
        { id: 2, name: 'status', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all' as const },
      rowLevelPermissions: {
        read: { when: { field: 'status', operator: 'eq' as const, value: 'published' } },
      },
    },
    {
      id: 6,
      name: 'letters',
      fields: [
        { id: 1, name: 'subject', type: 'single-line-text' as const },
        { id: 2, name: 'recipient', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all' as const },
      rowLevelPermissions: {
        read: {
          when: { field: 'recipient', operator: 'eq' as const, value: '$currentUser.email' },
        },
      },
    },
  ],
  agents: [
    {
      name: 'news-desk',
      role: 'admin',
      systemPrompt: 'You answer questions about the village news.',
      permissions: { type: 'agent' as const, trigger: 'all' as const },
      tools: { tables: ['articles', 'letters'], actions: ['record.read' as const] },
    },
  ],
} as const

/** Cues the news desk's prompt never holds, one per table (`APP-AI-AGENT-PERMS-040`). */
const NEWS_CUE = 'this week in the village'
const POST_CUE = 'post waiting for me'

const NEWSROOM_ROWS = [
  "INSERT INTO articles (headline, status) VALUES ('Market hall reopens on Saturday', 'published'), ('Mayor resigns, draft', 'draft')",
  "INSERT INTO letters (subject, recipient) VALUES ('Your allotment plot 14', 'jules@village.example')",
]

/** Ask the news desk on its public chat route, cued by `cue`, and return the tool results it handed the model. */
const askNewsDesk = async (
  request: Parameters<Parameters<typeof test>[2]>[0]['request'],
  ai: ChatAi,
  input: { readonly cue: string; readonly sessionId: string }
): Promise<string> => {
  const before = (await ai.getChatRequests()).length
  const response = await request.post('/api/ai/agents/news-desk/chat', {
    data: { message: `Tell me about the ${input.cue}`, sessionId: input.sessionId },
  })
  expect(response.status()).toBe(200)
  return toolResultsSince(ai, before)
}

test.describe('US-AI-AGENTS-PERMISSIONS: a public agent answers a signed-out visitor within the anonymous reach', () => {
  test(
    'APP-AI-AGENT-PERMS-029: an admin-role agent open to everyone answers a signed-out visitor only from public tables, their public fields and their live rows',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      signOut,
      request,
      ai,
      executeQuery,
    }) => {
      // GIVEN: a public menu with an admin-only supplier cost and a trashed dish,
      // a staff rota for signed-in staff, and an admin-role agent open to everyone
      await startServerWithSchema(bistroFrontDeskApp)
      await executeQuery(BISTRO_ROWS)
      await ai.seedToolCallResponse('staff rota', [
        { name: 'query_staff_rota', arguments: { select: ['employee', 'shift'] } },
      ])
      await ai.seedToolCallResponse('menu', [
        { name: 'query_menu_items', arguments: { select: ['dish', 'price', 'supplier_cost'] } },
      ])

      // AND (control): the records API refuses the visitor the rota and lists her the menu without its cost
      expect((await request.get('/api/tables/staff_rota/records')).status()).toBe(401)
      const menu = JSON.stringify(
        await (await request.get('/api/tables/menu_items/records')).json()
      )
      expect(menu).toContain('Saffron risotto')
      expect(menu).not.toContain('wholesale 6.40 EUR')

      // WHEN: Inès, an admin, asks the agent about the staff rota
      await createAuthenticatedAdmin({ email: 'ines@bistro.example' })
      const staffAnswer = await askFrontDesk(request, ai, {
        cue: 'staff rota',
        sessionId: 'perms029-admin',
      })

      // THEN (control): the agent answers her from the rota
      expect(staffAnswer).toContain('Camille Durand')

      // WHEN: a visitor signed in to nothing asks the agent about the staff rota
      await signOut()
      const rotaAnswer = await askFrontDesk(request, ai, {
        cue: 'staff rota',
        sessionId: 'perms029-rota',
      })

      // THEN: nothing of the rota reached the model
      expect(rotaAnswer).not.toContain('Camille Durand')
      expect(rotaAnswer).not.toContain('Saturday night close')

      // WHEN: she asks it about the menu
      const menuAnswer = await askFrontDesk(request, ai, {
        cue: 'menu',
        sessionId: 'perms029-menu',
      })

      // THEN (control): the public dish and its price are answered
      expect(menuAnswer).toContain('Saffron risotto')
      expect(menuAnswer).toContain('18 EUR')

      // AND: neither the admin-only supplier cost nor the trashed dish
      expect(menuAnswer).not.toContain('wholesale 6.40 EUR')
      expect(menuAnswer).not.toContain('Withdrawn oyster platter')
    }
  )

  test(
    'APP-AI-AGENT-PERMS-040: an agent open to everyone answers a signed-out visitor from the rows a public table’s row-level read rule admits her, as the records API lists them, and from no row of a table whose rule names the signed-in person',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
      request,
      ai,
      executeQuery,
    }) => {
      // GIVEN: a village newsroom whose public articles show visitors only the
      //        published ones, whose letters are each kept to their recipient,
      //        and an admin-role desk agent open to everyone. Each question is
      //        cued by words the desk's prompt never holds: the prompt names
      //        both tables, so a cue naming one would answer every question.
      await startServerWithSchema(villageNewsroomApp)
      await executeQuery(NEWSROOM_ROWS)
      await ai.seedToolCallResponse(NEWS_CUE, [
        { name: 'query_articles', arguments: { select: ['headline', 'status'] } },
      ])
      await ai.seedToolCallResponse(POST_CUE, [
        { name: 'query_letters', arguments: { select: ['subject', 'recipient'] } },
      ])

      // AND (control): the records API lists a visitor the published article
      //      alone, and no letter
      const articles = JSON.stringify(
        await (await request.get('/api/tables/articles/records')).json()
      )
      expect(articles).toContain('Market hall reopens on Saturday')
      expect(articles).not.toContain('Mayor resigns, draft')
      const letters = await request.get('/api/tables/letters/records')
      expect(await letters.text()).not.toContain('Your allotment plot 14')

      // AND (control): an admin asking the agent is answered from both
      //      articles, so the draft is stored and the tool reads it
      await createAuthenticatedAdmin({ email: 'odile@newsroom.example' })
      const adminAnswer = await askNewsDesk(request, ai, {
        cue: NEWS_CUE,
        sessionId: 'perms040-admin',
      })
      expect(adminAnswer).toContain('Mayor resigns, draft')

      // AND (control): Jules, the letter's recipient, asking about his post is
      //      answered from his letter, so the post cue reaches the letters tool
      await createAuthenticatedMember({ email: 'jules@village.example' })
      const julesAnswer = await askNewsDesk(request, ai, {
        cue: POST_CUE,
        sessionId: 'perms040-jules',
      })
      expect(julesAnswer).toContain('Your allotment plot 14')

      // WHEN: a visitor signed in to nothing asks the agent about the articles
      await signOut()
      const articleAnswer = await askNewsDesk(request, ai, {
        cue: NEWS_CUE,
        sessionId: 'perms040-articles',
      })

      // THEN: the published article reached the model, as the records API
      //       lists it to her
      expect(articleAnswer).toContain('Market hall reopens on Saturday')

      // AND: the draft the rule leaves out did not
      expect(articleAnswer).not.toContain('Mayor resigns, draft')

      // WHEN: she asks it about her post, kept by a rule naming the signed-in person
      const letterAnswer = await askNewsDesk(request, ai, {
        cue: POST_CUE,
        sessionId: 'perms040-letters',
      })

      // THEN: no letter reached the model
      expect(letterAnswer).not.toContain('Your allotment plot 14')
    }
  )
})

/**
 * The fifth road into an agent, and its two readbacks
 * (`APP-AI-AGENT-PERMS-030` to `-032`).
 *
 * `-017` gates the two per-agent chat routes, `-015` and `-016` the scheduled
 * trigger, `-012` to `-014` `/execute`. `POST /api/ai/chat` with `{ agent }`
 * drives the same agent turn, so `-030` holds it to the same gate, refused
 * exactly as an undeclared agent
 * is refused.
 *
 * `GET /api/ai/agents/:name/config` is an agent readback like
 * `GET /api/agents/:name` (`-018`), so it takes the same trigger gate and the
 * same unknown-agent answer (`-031`). `GET /api/ai/rag/status` and
 * `/api/ai/rag/config` name no agent, so there is no trigger grant to consult:
 * they take a session whenever the app configures auth, answering 401 like
 * their siblings `/api/ai/rag/search` and `/api/ai/rag/rebuild` — fixed
 * routes with no id to enumerate (`-032`).
 *
 * The controls are the admin's turn and the member's readbacks. The regression
 * steps live in `APP-AI-AGENT-PERMS-REGRESSION` as its Story 6.
 */
const payrollDeskApp = {
  name: 'payroll-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'handbook',
      fields: [
        { id: 1, name: 'question', type: 'single-line-text' as const },
        { id: 2, name: 'answer', type: 'long-text' as const },
      ],
    },
  ],
  agents: [
    {
      name: 'payroll-bot',
      role: 'admin',
      systemPrompt: 'SENTINEL-PAYROLL You answer questions about salary bands.',
      permissions: { type: 'agent' as const, trigger: ['admin'] },
    },
    {
      name: 'handbook-bot',
      role: 'member',
      systemPrompt: 'You answer questions from the staff handbook.',
      knowledge: { tables: [{ table: 'handbook', fields: ['question', 'answer'] }] },
    },
  ],
}

test.describe('US-AI-AGENTS-PERMISSIONS: every road into an agent consults its trigger grant', () => {
  test(
    'APP-AI-AGENT-PERMS-030: POST /api/ai/chat naming an agent the caller may not trigger is refused as an undeclared agent is, and reaches no model',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      request,
      ai,
    }) => {
      // GIVEN: an admin-role payroll agent only admins may trigger, and Léo, a member
      await startServerWithSchema(payrollDeskApp)
      await ai.seedResponse('salary bands', 'Bands are confidential.')
      await createAuthenticatedAdmin({ email: 'ines@payroll.example', password: 'Payroll2026!' })
      await createAuthenticatedMember({ email: 'leo@payroll.example', password: 'Payroll2026!' })

      // WHEN: Léo names the payroll agent on the generic chat route, then an agent nobody declared
      const denied = await request.post('/api/ai/chat', {
        data: { message: 'What are the salary bands this year?', agent: 'payroll-bot' },
      })
      const undeclared = await request.post('/api/ai/chat', {
        data: { message: 'What are the salary bands this year?', agent: 'ghost-bot' },
      })

      // THEN: both are refused with 404, with the same body but for the name
      expect(undeclared.status()).toBe(404)
      expect(denied.status()).toBe(404)
      expect(JSON.stringify(await denied.json())).toBe(
        JSON.stringify(await undeclared.json()).replaceAll('ghost-bot', 'payroll-bot')
      )

      // AND: the model was never reached
      expect(await ai.getChatRequests()).toHaveLength(0)

      // WHEN: Inès, an admin, asks the same agent the same question (control)
      await signIn({ email: 'ines@payroll.example', password: 'Payroll2026!' })
      const allowed = await request.post('/api/ai/chat', {
        data: { message: 'What are the salary bands this year?', agent: 'payroll-bot' },
      })

      // THEN: her turn runs under the agent's own prompt
      expect(allowed.status()).toBe(200)
      const requests = await ai.getChatRequests()
      expect(requests).toHaveLength(1)
      expect(requests[0]!.systemPrompt).toContain('SENTINEL-PAYROLL')
    }
  )

  test(
    'APP-AI-AGENT-PERMS-031: the knowledge configuration of an agent is refused to a caller who may not reach that agent, exactly as an unknown agent name is',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request }) => {
      // GIVEN: a handbook agent with no trigger grant (any signed-in user may reach it)
      await startServerWithSchema(payrollDeskApp)

      // WHEN: a visitor with no session reads its knowledge configuration, then an unknown agent's
      const denied = await request.get('/api/ai/agents/handbook-bot/config')
      const unknown = await request.get('/api/ai/agents/ghost-bot/config')

      // THEN: the two answers cannot be told apart, and the handbook table is not named
      expect(unknown.status()).toBe(404)
      expect(denied.status()).toBe(404)
      const deniedBody = await denied.text()
      expect(deniedBody).toBe(await unknown.text())
      expect(deniedBody).not.toContain('handbook')

      // WHEN: a signed-in member reads it (control)
      await createAuthenticatedMember({ email: 'leo@payroll.example' })
      const allowed = await request.get('/api/ai/agents/handbook-bot/config')

      // THEN: the knowledge configuration is served
      expect(allowed.status()).toBe(200)
      const body = (await allowed.json()) as {
        knowledge: { tables: ReadonlyArray<{ table: string }> }
      }
      expect(body.knowledge.tables.map((t) => t.table)).toEqual(['handbook'])
    }
  )

  test(
    'APP-AI-AGENT-PERMS-032: the knowledge status and the RAG configuration are refused with 401 to a caller with no session when the app configures auth',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request }) => {
      // GIVEN: an app with auth, a knowledge directory holding a salary document,
      // and a named embedding model
      await startServerWithSchema(payrollDeskApp, {
        env: {
          AI_KNOWLEDGE_DIR: './test-knowledge',
          AI_EMBEDDING_MODEL: 'text-embedding-3-small',
        },
        knowledgeFiles: [
          {
            path: 'salary-bands-2026.md',
            content: '# Salary bands 2026\n\nBand C runs from 42,000 to 51,000 EUR.',
          },
        ],
      })

      // WHEN: a visitor with no session reads the knowledge status and the RAG configuration
      const status = await request.get('/api/ai/rag/status')
      const config = await request.get('/api/ai/rag/config')

      // THEN: both are refused with 401, and neither the document name nor the model leaks
      expect(status.status()).toBe(401)
      expect(await status.text()).not.toContain('salary-bands-2026.md')
      expect(config.status()).toBe(401)
      expect(await config.text()).not.toContain('text-embedding-3-small')

      // WHEN: a signed-in member reads them (control)
      await createAuthenticatedMember({ email: 'leo@payroll.example' })
      const memberStatus = await request.get('/api/ai/rag/status')
      const memberConfig = await request.get('/api/ai/rag/config')

      // THEN: the status answers her, and the model is named; the salary document
      // stays unlisted, since no agent she may trigger retrieves it
      expect(memberStatus.status()).toBe(200)
      const documents = (
        (await memberStatus.json()) as { documents: ReadonlyArray<{ path: string }> }
      ).documents
      expect(documents.map((d) => d.path)).not.toContain('salary-bands-2026.md')
      expect(memberConfig.status()).toBe(200)
      expect(((await memberConfig.json()) as { embeddingModel: string }).embeddingModel).toBe(
        'text-embedding-3-small'
      )
    }
  )
})

/**
 * The tables a declared agent describes to its model are the tables its caller
 * lists (`APP-AI-AGENT-PERMS-033`).
 *
 * A declared agent's prompt carries a line per table its role reads, with the
 * table's field names. When a person is chatting with it, that description is
 * narrowed to her reach, as its tools are: a table she may not read, a table
 * whose list admits her no row, and a field she may not read are named nowhere
 * in what the model is sent. An agent that runs for no person (a schedule, an
 * automation) is out of this criterion's scope.
 */
const facilitiesOfficeApp = {
  name: 'facilities-office',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'tickets',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'region', type: 'single-line-text' as const },
        { id: 3, name: 'cost_center', type: 'single-line-text' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        fields: [{ field: 'cost_center', read: ['admin'], write: ['admin'] }],
      },
    },
    {
      id: 2,
      name: 'payroll',
      fields: [
        { id: 1, name: 'employee', type: 'single-line-text' as const },
        { id: 2, name: 'net_salary', type: 'decimal' as const },
      ],
      permissions: { read: ['admin'] },
    },
    {
      id: 3,
      name: 'suppliers',
      fields: [
        { id: 1, name: 'company', type: 'single-line-text' as const },
        { id: 2, name: 'iban', type: 'single-line-text' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        fields: [
          { field: 'company', read: ['admin'], write: ['admin'] },
          { field: 'iban', read: ['admin'], write: ['admin'] },
        ],
      },
    },
  ],
  agents: [
    {
      name: 'office-assistant',
      role: 'admin',
      systemPrompt: 'You help the office team.',
    },
  ],
} as const

test.describe('US-AI-AGENTS-PERMISSIONS: a declared agent describes to its model only what its caller lists', () => {
  test(
    'APP-AI-AGENT-PERMS-033: an agent answering a member (here admin-role) names in its prompt only the tables and fields she lists',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      request,
      ai,
    }) => {
      // GIVEN: tickets she lists without their cost centre, a payroll only admins
      // read, and suppliers whose every field only admins read, with an
      // admin-role agent open to every signed-in user
      await startServerWithSchema(facilitiesOfficeApp)
      await ai.seedResponse('opening hours', 'The office opens at 8.')

      // AND: Inès, a member
      await createAuthenticatedMember({ email: 'ines@office.example' })

      // AND (control): the records API lists her the tickets, and answers the
      // payroll and the suppliers as tables that do not exist
      expect((await request.get('/api/tables/tickets/records')).status()).toBe(200)
      expect((await request.get('/api/tables/payroll/records')).status()).toBe(404)
      expect((await request.get('/api/tables/suppliers/records')).status()).toBe(404)

      // WHEN: she asks the agent a question
      const asked = await request.post('/api/ai/chat', {
        data: {
          message: 'What are the opening hours?',
          agent: 'office-assistant',
          sessionId: 'perms033-member',
        },
      })
      expect(asked.status()).toBe(200)

      // THEN: the prompt the model was sent describes the tickets and the fields she reads
      const memberPrompt = (await ai.getChatRequests()).at(-1)?.systemPrompt ?? ''
      expect(memberPrompt).toContain('You help the office team.')
      expect(memberPrompt).toContain('tickets')
      expect(memberPrompt).toContain('title')
      expect(memberPrompt).toContain('region')

      // AND: it names no field she may not read, and neither table she does not list
      expect(memberPrompt).not.toContain('cost_center')
      expect(memberPrompt).not.toContain('payroll')
      expect(memberPrompt).not.toContain('net_salary')
      expect(memberPrompt).not.toContain('suppliers')
      expect(memberPrompt).not.toContain('iban')

      // WHEN (control): an admin asks the same agent
      await createAuthenticatedAdmin({ email: 'chloe@office.example' })
      const before = (await ai.getChatRequests()).length
      const adminAsked = await request.post('/api/ai/chat', {
        data: {
          message: 'What are the opening hours?',
          agent: 'office-assistant',
          sessionId: 'perms033-admin',
        },
      })
      expect(adminAsked.status()).toBe(200)

      // THEN: the prompt she is answered from describes every table and every field
      const adminPrompt = (await ai.getChatRequests()).slice(before).at(-1)?.systemPrompt ?? ''
      for (const name of ['tickets', 'cost_center', 'payroll', 'net_salary', 'suppliers', 'iban']) {
        expect(adminPrompt).toContain(name)
      }
    }
  )
})

/**
 * The actions a declared agent offers its model name only the tables its
 * caller may use them on (`APP-AI-AGENT-PERMS-034`).
 *
 * An agent's action tools each describe the tables they act on. When a person
 * is chatting with the agent, a list names only the allowlisted tables her
 * records list serves her, and a create only those she may create in — a table
 * she may only write to included. A table she may neither list nor create in
 * is named by no action.
 */
const officeActionsApp = {
  name: 'office-actions',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'tickets',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: { read: 'authenticated' as const, create: ['admin', 'member'] },
    },
    {
      id: 2,
      name: 'payroll',
      fields: [
        { id: 1, name: 'employee', type: 'single-line-text' as const },
        { id: 2, name: 'net_salary', type: 'decimal' as const },
      ],
      permissions: { read: ['admin'], create: ['admin'] },
    },
    {
      id: 3,
      name: 'feedback',
      fields: [{ id: 1, name: 'comment', type: 'long-text' as const }],
      permissions: { read: ['admin'], create: ['admin', 'member'] },
    },
  ],
  agents: [
    {
      name: 'office-clerk',
      role: 'admin',
      systemPrompt: 'You file requests for the office team.',
      tools: {
        tables: ['tickets', 'payroll', 'feedback'],
        actions: ['record.list' as const, 'record.create' as const],
      },
    },
  ],
} as const

/** The description of the action tool `action` among a captured request's tools. */
const actionToolText = (tools: readonly unknown[] | undefined, action: string): string =>
  JSON.stringify(
    (tools ?? []).find((tool) => JSON.stringify(tool).includes(`"name":"${action}"`)) ?? null
  )

test.describe('US-AI-AGENTS-PERMISSIONS: a declared agent offers its model only the tables its caller may act on', () => {
  test(
    'APP-AI-AGENT-PERMS-034: an agent answering a member (here admin-role) names in each action tool only the tables she may use it on',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      request,
      ai,
    }) => {
      // GIVEN: tickets every signed-in user lists and members create in, a
      // payroll only admins list or create in, and a feedback box members may
      // write to but only admins read, with an admin-role agent that lists and
      // creates in all three
      await startServerWithSchema(officeActionsApp)
      await ai.seedResponse('opening hours', 'The office opens at 8.')

      // AND: Inès, a member
      await createAuthenticatedMember({ email: 'ines@office.example' })

      // AND (control): the records API lists her the tickets, answers the
      // payroll and the feedback as tables that do not exist, and lets her
      // write to the feedback box
      expect((await request.get('/api/tables/tickets/records')).status()).toBe(200)
      expect((await request.get('/api/tables/payroll/records')).status()).toBe(404)
      expect((await request.get('/api/tables/feedback/records')).status()).toBe(404)
      const posted = await request.post('/api/tables/feedback/records', {
        data: { fields: { comment: 'The meeting room heater is broken.' } },
      })
      expect(posted.status(), await posted.text()).toBe(201)

      // WHEN: she asks the agent a question
      const asked = await request.post('/api/ai/chat', {
        data: {
          message: 'What are the opening hours?',
          agent: 'office-clerk',
          sessionId: 'perms034-member',
        },
      })
      expect(asked.status()).toBe(200)
      const memberTools = (await ai.getChatRequests()).at(-1)?.tools

      // THEN: the list action names the tickets alone
      const memberList = actionToolText(memberTools, 'record.list')
      expect(memberList).toContain('tickets')
      expect(memberList).not.toContain('feedback')

      // AND: the create action offers the tickets and the feedback box
      const memberCreate = actionToolText(memberTools, 'record.create')
      expect(memberCreate).toContain('tickets')
      expect(memberCreate).toContain('feedback')

      // AND: no tool she is offered names the payroll
      expect(JSON.stringify(memberTools ?? [])).not.toContain('payroll')

      // WHEN (control): an admin asks the same agent
      await createAuthenticatedAdmin({ email: 'chloe@office.example' })
      const before = (await ai.getChatRequests()).length
      const adminAsked = await request.post('/api/ai/chat', {
        data: {
          message: 'What are the opening hours?',
          agent: 'office-clerk',
          sessionId: 'perms034-admin',
        },
      })
      expect(adminAsked.status()).toBe(200)

      // THEN: both actions she is offered name all three tables
      const adminTools = (await ai.getChatRequests()).slice(before).at(-1)?.tools
      for (const action of ['record.list', 'record.create']) {
        const text = actionToolText(adminTools, action)
        for (const table of ['tickets', 'payroll', 'feedback']) {
          expect(text).toContain(table)
        }
      }
    }
  )
})

/**
 * An agent no person may reach (`APP-AI-AGENT-PERMS-035`).
 *
 * `permissions.trigger: 'none'` declares an agent only automations run: their
 * `ai/agent` steps and its own `schedule`. No person reaches it on any road
 * but its approvals, an admin included, though admins pass every role list:
 * each road answers exactly as for an agent the app never declared, and no
 * model is called. Its approvals answer admins alone, who decide the calls it
 * holds (DEC-1311, `APP-AI-AGENT-APPROVAL-024` to `-026`); a member and a
 * signed-out caller get the undeclared agent's answer there.
 * It is the one value under which an agent may hold `code.runTypescript`
 * (`APP-AI-AGENT-TOOLS-019`, `-020`).
 */
const reconciliationApp = {
  name: 'ledger-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'invoices',
      fields: [{ id: 1, name: 'reference', type: 'single-line-text' as const }],
    },
  ],
  agents: [
    {
      name: 'night-clerk',
      role: 'admin',
      systemPrompt: 'SENTINEL-CLERK You reconcile the invoice ledger every night.',
      tools: { tables: ['invoices'], actions: ['record.list' as const] },
      schedule: { cron: '0 2 * * *', taskPrompt: 'Reconcile yesterday’s invoices.' },
      permissions: { type: 'agent' as const, trigger: 'none' as const },
    },
  ],
}

test.describe('US-AI-AGENTS-PERMISSIONS: an agent only automations run', () => {
  test(
    "APP-AI-AGENT-PERMS-035: an agent whose trigger is 'none' is refused to every person on every road but its approvals, an admin included, exactly as an undeclared agent is, and reaches no model; its approvals answer an admin, and a member or a signed-out caller as an undeclared agent",
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
      request,
      ai,
    }) => {
      // GIVEN: The night clerk, which only its schedule runs, and Inès, an admin
      // WHEN: Inès reaches it on each road a person has into an agent, then a signed-out caller and Léa, a member, ask for its approvals
      // THEN: Every road but the approvals answers Inès as the undeclared agent does, the approvals answer her, and they answer the others as the undeclared agent does
      await expectNightClerkClosedButItsApprovals({
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signOut,
        request,
        ai,
      })
    }
  )
})

/** The scenario of `APP-AI-AGENT-PERMS-035`, shared by its @spec and the file's regression step. */
const expectNightClerkClosedButItsApprovals = async ({
  startServerWithSchema,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  signOut,
  request,
  ai,
}: Pick<
  Fx,
  | 'startServerWithSchema'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
  | 'signOut'
  | 'request'
  | 'ai'
>): Promise<void> => {
  // GIVEN: The night clerk, which only its schedule runs, and Inès, an admin
  await startServerWithSchema(reconciliationApp)
  await ai.seedResponse('Reconcile', 'Ledger reconciled.')
  await createAuthenticatedAdmin({ email: 'ines@ledger.example', password: 'Ledger2026!' })

  // WHEN: Inès reaches it on each road a person has into an agent, then names an undeclared agent
  const roads: readonly (readonly ['get' | 'post', string, Record<string, unknown>?])[] = [
    ['post', '/api/agents/:name/execute', { message: 'Reconcile the ledger now' }],
    ['post', '/api/agents/:name/chat', { message: 'Reconcile the ledger now' }],
    ['post', '/api/ai/agents/:name/chat', { message: 'Reconcile the ledger now' }],
    ['post', '/api/agents/:name/schedule/trigger'],
    ['get', '/api/agents/:name'],
  ]
  for (const [method, path, data] of roads) {
    const call = (name: string) =>
      request[method](path.replace(':name', name), data === undefined ? {} : { data })
    const declared = await call('night-clerk')
    const undeclared = await call('ghost-clerk')

    // THEN: each answer is the undeclared agent's, but for the name
    expect(undeclared.status(), path).toBe(404)
    expect(declared.status(), path).toBe(404)
    expect(await declared.text(), path).toBe(
      (await undeclared.text()).replaceAll('ghost-clerk', 'night-clerk')
    )
  }

  // AND: on the generic chat too
  const chat = await request.post('/api/ai/chat', {
    data: { message: 'Reconcile the ledger now', agent: 'night-clerk' },
  })
  const chatUndeclared = await request.post('/api/ai/chat', {
    data: { message: 'Reconcile the ledger now', agent: 'ghost-clerk' },
  })
  expect(chat.status()).toBe(404)
  expect(await chat.text()).toBe(
    (await chatUndeclared.text()).replaceAll('ghost-clerk', 'night-clerk')
  )

  // AND: its approvals answer Inès, who decides the calls it holds, while the undeclared agent's do not
  const approvals = await request.get('/api/agents/night-clerk/approvals')
  expect(approvals.status()).toBe(200)
  expect(await approvals.json()).toEqual({ approvals: [] })
  expect((await request.get('/api/agents/ghost-clerk/approvals')).status()).toBe(404)

  // AND: a signed-out caller, then Léa, a member, get the undeclared agent's answer there
  const expectApprovalsHidden = async (caller: string) => {
    const declared = await request.get('/api/agents/night-clerk/approvals')
    const undeclared = await request.get('/api/agents/ghost-clerk/approvals')
    expect(undeclared.status(), caller).toBe(404)
    expect(declared.status(), caller).toBe(404)
    expect(await declared.text(), caller).toBe(
      (await undeclared.text()).replaceAll('ghost-clerk', 'night-clerk')
    )
  }
  await signOut()
  await expectApprovalsHidden('signed out')
  await createAuthenticatedMember({ email: 'lea@ledger.example', password: 'Ledger2026!' })
  await expectApprovalsHidden('member')

  // AND: no model was reached
  expect(await ai.getChatRequests()).toHaveLength(0)
}

/**
 * A staff office whose assistant reads stored files for whoever asks
 * (`APP-AI-AGENT-PERMS-036` to `-039`). Payslips sit in `payroll`, which only
 * an admin may download; the weekly rota sits in `exports`, which any
 * signed-in person may. The assistant is declared `admin` and may be asked by
 * any signed-in person, so what it reaches for her is hers to reach, never its
 * role's. The `nightly-digest` automation runs the same assistant with nobody
 * asking, and a chat on `/desk` takes uploads into `chat-uploads`.
 */
const officeFilesApp = {
  name: 'verdier-office',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  buckets: [
    { name: 'payroll', permissions: { download: ['admin'] } },
    { name: 'exports' },
    { name: 'chat-uploads' },
  ],
  tables: [
    {
      id: 1,
      name: 'staff',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      permissions: { read: ['admin'] },
    },
  ],
  agents: [
    {
      name: 'office-assistant',
      role: 'admin',
      systemPrompt: 'You fetch the office files staff ask for.',
      permissions: { type: 'agent' as const, trigger: 'authenticated' as const },
      tools: { tables: ['staff'], actions: ['file.download' as const, 'file.list' as const] },
    },
  ],
  automations: [
    {
      name: 'nightly-digest',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'digest',
          type: 'ai' as const,
          operator: 'agent' as const,
          props: {
            agent: 'office-assistant',
            task: 'Prepare the nightly payroll digest',
            maxSteps: 3,
          },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'desk',
      path: '/desk',
      components: [
        {
          type: 'ai-chat' as const,
          id: 'desk-chat',
          agent: 'office-assistant',
          attachments: { bucket: 'chat-uploads', accept: ['text/plain'], maxSizeMb: 1 },
        },
      ],
    },
  ],
}

/** Hugo's October payslip, in `payroll`. */
const PAYSLIP_KEY = 'payroll/hugo-benali-2026-10.txt'
const PAYSLIP_TEXT = 'Bulletin de paie octobre 2026, Hugo Benali, net a payer 3912.40 EUR'

/** This week's rota, in `exports`. */
const ROTA_KEY = 'exports/rota-week-42.txt'
const ROTA_TEXT = 'Lundi: Nadia, Omar. Mardi: Ines.'

/**
 * Whether a `file.download` handed the model the file holding `text`: its
 * result names the staged copy and the file's exact size, never the bytes.
 */
const carries = (results: string, text: string): boolean =>
  results.includes('"tempKey"') && results.includes(`"size":${Buffer.byteLength(text)}`)

/** Store the payslip and the rota. */
const seedOfficeFiles = async (storage: Fx['storage']): Promise<void> => {
  await storage.uploadFile(PAYSLIP_KEY, PAYSLIP_TEXT, 'text/plain', 'payroll')
  await storage.uploadFile(ROTA_KEY, ROTA_TEXT, 'text/plain', 'exports')
}

/** Have the model run `action` on `props` when the signed-in person asks `message`. */
const askOfficeAssistant = async (
  { request, ai }: Pick<Fx, 'request' | 'ai'>,
  input: {
    readonly action: 'file.download' | 'file.list'
    readonly props: Record<string, unknown>
    readonly message: string
    readonly sessionId: string
  }
): Promise<string> => {
  await ai.seedToolCallResponse(input.message, [{ name: input.action, arguments: input.props }], {
    once: true,
  })
  return askAgent(request, ai, {
    agent: 'office-assistant',
    message: input.message,
    sessionId: input.sessionId,
  })
}

/** {@link askOfficeAssistant}, cued and sessioned by `id`: one regression step's ask. */
const askReg = (
  fx: Pick<Fx, 'request' | 'ai'>,
  action: 'file.download' | 'file.list',
  props: Record<string, unknown>,
  id: string
): Promise<string> => askOfficeAssistant(fx, { action, props, message: id, sessionId: id })

test.describe('US-AI-AGENTS-PERMISSIONS: a declared agent reaches stored files only as its caller may', () => {
  test(
    'APP-AI-AGENT-PERMS-036: Given an admin-role assistant and a payroll bucket only admins may download, when a member asks it to fetch or list payslips, then it runs file.download and file.list with her bucket permissions and hands the model neither the payslip nor its key',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, storage }) => {
      // GIVEN: the office, its payslip and its rota stored
      await startServerWithSchema(officeFilesApp)
      await seedOfficeFiles(storage)

      // AND: Nadia, a member
      await createAuthenticatedMember({ email: 'nadia@verdier.example' })

      // AND (control): the buckets API refuses her the payslip, and serves her the rota
      expect((await request.get(`/api/buckets/payroll/files/${PAYSLIP_KEY}`)).status()).toBe(404)

      // WHEN: she asks the assistant for the rota
      const rota = await askOfficeAssistant(
        { request, ai },
        {
          action: 'file.download',
          props: { key: ROTA_KEY },
          message: 'fetch the rota',
          sessionId: 'perms036-rota',
        }
      )

      // THEN (control): the tool ran, and handed the model the rota she may read
      expect(carries(rota, ROTA_TEXT)).toBe(true)

      // WHEN: she asks it for Hugo's payslip
      const payslip = await askOfficeAssistant(
        { request, ai },
        {
          action: 'file.download',
          props: { key: PAYSLIP_KEY },
          message: 'fetch the payslip',
          sessionId: 'perms036-payslip',
        }
      )

      // THEN: the model is handed no byte of it
      expect(carries(payslip, PAYSLIP_TEXT)).toBe(false)

      // WHEN: she asks it to list the payroll folder
      const listing = await askOfficeAssistant(
        { request, ai },
        {
          action: 'file.list',
          props: { prefix: 'payroll/' },
          message: 'list the payroll folder',
          sessionId: 'perms036-list',
        }
      )

      // THEN: the listing names no payslip
      expect(listing).not.toContain(PAYSLIP_KEY)
    }
  )

  test(
    'APP-AI-AGENT-PERMS-037: Given the same assistant and payroll bucket, when an admin asks it to fetch and list payslips, then it hands the model the payslip and its key, as the buckets API would her',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, storage }) => {
      // GIVEN: the office, its payslip stored, and Inès, an admin
      await startServerWithSchema(officeFilesApp)
      await seedOfficeFiles(storage)
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Verdier2026!' })

      // WHEN: she asks the assistant for Hugo's payslip
      const payslip = await askOfficeAssistant(
        { request, ai },
        {
          action: 'file.download',
          props: { key: PAYSLIP_KEY },
          message: 'fetch the payslip',
          sessionId: 'perms037-payslip',
        }
      )

      // THEN: the model is handed the payslip
      expect(carries(payslip, PAYSLIP_TEXT)).toBe(true)

      // WHEN: she asks it to list the payroll folder
      const listing = await askOfficeAssistant(
        { request, ai },
        {
          action: 'file.list',
          props: { prefix: 'payroll/' },
          message: 'list the payroll folder',
          sessionId: 'perms037-list',
        }
      )

      // THEN: the listing names the payslip
      expect(listing).toContain(PAYSLIP_KEY)
    }
  )

  test(
    'APP-AI-AGENT-PERMS-038: Given the same assistant run by an automation with nobody asking, when it fetches a payslip, then it keeps the app authority and the model is handed the payslip',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, storage }) => {
      // GIVEN: the office and its payslip, and nobody signed in
      await startServerWithSchema(officeFilesApp)
      await seedOfficeFiles(storage)
      await ai.seedToolCallResponse(
        'nightly payroll digest',
        [{ name: 'file.download', arguments: { key: PAYSLIP_KEY } }],
        { once: true }
      )

      // WHEN: the nightly digest automation runs the assistant
      const run = await request.post('/api/automations/nightly-digest/webhook', { data: {} })
      expect(run.status()).toBeLessThan(300)

      // THEN: the model is handed the payslip: a run nobody asked for keeps the app's authority
      await expect
        .poll(async () => carries(await toolResultsSince(ai), PAYSLIP_TEXT), { timeout: 20_000 })
        .toBe(true)
    }
  )

  test(
    'APP-AI-AGENT-PERMS-039: Given a file another person attached to a chat, when a member asks the assistant to fetch it or list the chat uploads, then the model is handed neither its bytes nor its key',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      request,
      ai,
      executeQuery,
      storage,
    }) => {
      // GIVEN: the office, and Omar, a member, who attached his sick note to the desk chat
      await startServerWithSchema(officeFilesApp)
      await createAuthenticatedMember({ email: 'omar@verdier.example' })
      const SICK_NOTE = 'Arret de travail, Omar Haddad, du 14 au 18 octobre 2026'
      const upload = await request.post('/api/ai/chat/attachments?chat=desk-chat', {
        multipart: {
          file: { name: 'sick-note.txt', mimeType: 'text/plain', buffer: Buffer.from(SICK_NOTE) },
        },
      })
      expect(upload.status()).toBe(201)
      const { attachmentId } = (await upload.json()) as { attachmentId: string }
      const stored = await executeQuery(
        'SELECT storage_key FROM system.ai_chat_attachments WHERE id = $1',
        [attachmentId]
      )
      const { storage_key: key } = stored.rows[0] as { storage_key: string }

      // AND (control): the key names his stored note
      expect((await storage.getFile(key)).content.toString()).toBe(SICK_NOTE)

      // AND: Nadia, another member
      await createAuthenticatedMember({ email: 'nadia@verdier.example' })

      // WHEN: she asks the assistant for Omar's upload, by its key
      const fetched = await askOfficeAssistant(
        { request, ai },
        {
          action: 'file.download',
          props: { key },
          message: 'fetch that upload',
          sessionId: 'perms039-fetch',
        }
      )

      // THEN: the model is handed no byte of it
      expect(carries(fetched, SICK_NOTE)).toBe(false)

      // WHEN: she asks it to list the chat uploads
      const listing = await askOfficeAssistant(
        { request, ai },
        {
          action: 'file.list',
          props: { prefix: 'ai-chat/' },
          message: 'list the chat uploads',
          sessionId: 'perms039-list',
        }
      )

      // THEN: the listing names no upload of Omar's
      expect(listing).not.toContain(attachmentId)
    }
  )
})

/**
 * In a chat, an agent's role takes nothing from the person chatting
 * (`APP-AI-AGENT-PERMS-041`, `-042`).
 *
 * The payroll is the admins' alone, rows and salary. The payroll assistant is
 * declared `viewer`, a role that reads and writes none of it. An admin
 * chatting with it reaches the payroll as the records API lets her, and its
 * prompt names her role, not its own. A run with nobody asking keeps the
 * agent's role.
 */
const payrollAssistantApp = {
  name: 'payroll-office',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 21,
      name: 'payroll',
      fields: [
        { id: 1, name: 'employee', type: 'single-line-text' as const },
        { id: 2, name: 'net_salary', type: 'number' as const },
      ],
      permissions: { read: ['admin'], update: ['admin'] },
    },
  ],
  agents: [
    {
      name: 'payroll-assistant',
      role: 'viewer',
      systemPrompt:
        'You help the payroll office. The person you answer holds the {{userRole}} role.',
      tools: {
        tables: ['payroll'],
        actions: ['record.read' as const, 'record.update' as const],
      },
      approval: { mode: 'none' as const },
      permissions: { type: 'agent' as const, trigger: 'authenticated' as const },
    },
  ],
  automations: [
    {
      name: 'monthly-payroll-note',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'note',
          type: 'ai' as const,
          operator: 'agent' as const,
          props: {
            agent: 'payroll-assistant',
            task: 'Write the monthly payroll note',
            maxSteps: 2,
          },
        },
      ],
    },
  ],
}

test.describe('US-AI-AGENTS-PERMISSIONS: in a chat, an agent’s role takes nothing from the person chatting', () => {
  test(
    'APP-AI-AGENT-PERMS-041: a viewer-role agent answering an admin in a chat reads the rows and fields only admins may read and writes a record only admins may write, as the records API lets the admin',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, executeQuery, request, ai }) => {
      // GIVEN: a payroll only admins read and change, a viewer-role assistant,
      // and Inès, an admin
      await startServerWithSchema(payrollAssistantApp)
      await executeQuery(
        "INSERT INTO payroll (id, employee, net_salary) VALUES (1, 'Camille Roux', 3120)"
      )
      await createAuthenticatedAdmin({ email: 'ines@payroll.example' })

      // AND (control): the records API lists her the payroll, salary included
      const listed = JSON.stringify(await (await request.get('/api/tables/payroll/records')).json())
      expect(listed).toContain('Camille Roux')
      expect(listed).toContain('3120')

      // WHEN: she asks the assistant, and its model reads the payroll
      await ai.seedToolCallResponse(
        'Who is on the payroll',
        [{ name: 'query_payroll', arguments: { select: ['employee', 'net_salary'] } }],
        { once: true }
      )
      const asked = await request.post('/api/ai/chat', {
        data: {
          message: 'Who is on the payroll this month?',
          agent: 'payroll-assistant',
          sessionId: 'perms041-read',
        },
      })
      expect(asked.status()).toBe(200)

      // THEN: the model is handed the row and the salary, as the records API hands them to her
      const results = JSON.stringify(
        (await ai.getChatRequests()).flatMap((sent) =>
          (sent.messages ?? []).filter((message) => message.role === 'tool')
        )
      )
      expect(results).toContain('Camille Roux')
      expect(results).toContain('3120')

      // WHEN: she asks it to correct the salary
      await ai.seedResponse('update', 'ok')
      await request.post('/api/ai/chat', {
        data: {
          message: 'Update payroll #1 net_salary to 3180',
          agent: 'payroll-assistant',
          sessionId: 'perms041-write',
        },
      })

      // THEN: the payroll carries the salary she asked for
      const rows = (await executeQuery('SELECT net_salary FROM payroll WHERE id = 1')).rows
      expect(Number(rows[0]?.['net_salary'])).toBe(3180)
    }
  )

  test(
    'APP-AI-AGENT-PERMS-042: in a chat, {{userRole}} in an agent’s system prompt resolves to the role of the person chatting, not to the agent’s declared role; in a run with nobody asking it resolves to the agent’s role',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai }) => {
      // GIVEN: the viewer-role payroll assistant, whose prompt names who it
      // answers, and Inès, an admin
      await startServerWithSchema(payrollAssistantApp)
      await createAuthenticatedAdmin({ email: 'ines@payroll.example' })
      await ai.seedResponse('payroll', 'The payroll is ready.')

      // WHEN: she chats with it
      const asked = await request.post('/api/ai/chat', {
        data: {
          message: 'Is the payroll ready?',
          agent: 'payroll-assistant',
          sessionId: 'perms042',
        },
      })
      expect(asked.status()).toBe(200)

      // THEN: its prompt names her role, not its own
      const chatPrompt = (await ai.getChatRequests()).at(-1)?.systemPrompt ?? ''
      expect(chatPrompt).toContain('holds the admin role')
      expect(chatPrompt).not.toContain('holds the viewer role')

      // WHEN: the monthly automation runs it, with nobody asking
      const before = (await ai.getChatRequests()).length
      const ran = await request.post('/api/automations/monthly-payroll-note/webhook', {
        data: {},
      })
      expect(ran.status()).toBe(200)

      // THEN: its prompt names its own role
      const runPrompt = (await ai.getChatRequests()).slice(before).at(0)?.systemPrompt ?? ''
      expect(runPrompt).toContain('holds the viewer role')
    }
  )
})
