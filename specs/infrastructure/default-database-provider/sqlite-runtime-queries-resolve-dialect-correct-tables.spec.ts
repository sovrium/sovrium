/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for "a runtime query resolves its table object by dialect".
 *
 * Source story: docs/user-stories/as-developer/infrastructure/default-database-provider.md
 *               (US-INFRASTRUCTURE-DEFAULT-DATABASE-PROVIDER-003)
 * Schema:
 *   - Dialect selectors — src/infrastructure/database/drizzle/dialect-schema.ts
 *     (`resolveDialectSchema`, `authUsersTable`, `authAccountsTable`,
 *      `authVerificationsTable`)
 *
 * What this file verifies — and why it is a SEPARATE file from
 * `zero-config-sqlite-default-postgresql-when-configured.spec.ts`.
 *
 * That file's `API-DB-PROVIDER-023..030` lock *DDL* parity: the SQL Sovrium
 * GENERATES at schema-init is dialect-correct. They say nothing about the SQL
 * Sovrium RUNS afterwards — a different mechanism entirely (`isSqliteRuntime()`
 * branches at generation time vs `resolveDialectSchema()` at query time), so a
 * green DDL suite is fully compatible with a runtime query naming a table that
 * does not exist. DEC-082 records that distinction; this file is its contract.
 *
 * WHAT THESE SPECS GUARD. A runtime call site that handed a PostgreSQL Drizzle table
 * object to a SQLite query builder would emit SQL naming `auth.user` /
 * `system.activity_logs` / `system.automation_approval_requests` — physical tables that do
 * not exist under SQLite, where the namespace is a flat `auth_` / `system_` prefix. Four
 * sites are covered:
 *
 *   1. `auth/better-auth/invitation-queries.ts`
 *   2. `database/table-queries/activity-queries.ts`
 *   3. `database/table-queries/query-helpers/activity-log-helpers.ts` ← the WRITE half of
 *      the activity feature
 *   4. `database/repositories/ai/approval-repository-live.ts`
 *
 * All four resolve by dialect, through the selectors of `drizzle/dialect-schema.ts` —
 * `resolveDialectSchema()`, `authUsersTable()` and `authVerificationsTable()`. Each
 * criterion asserts, under `databaseEngine: 'sqlite'`, a contract its PostgreSQL control
 * already covers, so a regression at one of the four sites reddens exactly one criterion
 * here and nothing in the pg suite, which is the whole reason the file is separate.
 *
 * The server fixture boots PostgreSQL unless a spec asks for SQLite, and every other spec
 * that covers these four paths takes that default —
 * `specs/user-management/admin-user-management/invite-user.spec.ts`,
 * `specs/analytics/activity-logging/*.spec.ts`, `specs/ai/agents/approval.spec.ts`. Those
 * files ARE the PostgreSQL control for the five criteria here: they assert the same
 * behaviours. These specs deliberately do not duplicate them; they re-assert the identical
 * contract with `databaseEngine: 'sqlite'` and nothing else changed.
 *
 * Two of the four sites would fail LOUDLY (a 500 the caller sees) and two fail SILENTLY
 * (`Effect.ignore` in `logActivity`, `Effect.result`-discard in `runApprovalMirror` /
 * `runApproverEmailLookup`). The silent pair is why each spec below asserts an AT-REST
 * channel — a direct `executeQuery` against the SQLite physical table — alongside the HTTP
 * channel: a swallowed write leaves the API response perfectly well-formed and the row
 * simply absent, so an HTTP-only assertion could pass over a broken path.
 */

import { test, expect } from '@/specs/fixtures'

/**
 * A minimal dynamic table — a `tasks` list with a title and a done flag. Mirrors
 * the fixture used by the sibling selection specs so the activity criteria
 * exercise a realistic record-create rather than a degenerate one.
 */
const tasksTable = {
  id: 1,
  name: 'tasks',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'done', type: 'checkbox' as const },
  ],
}

const ADMIN_EMAIL = 'admin@sqlite-test.example.com'
const ADMIN_PASSWORD = 'SqliteAdmin123!'
const ADMIN_NAME = 'SQLite Admin'

test.describe('US-INFRASTRUCTURE-DEFAULT-DATABASE-PROVIDER-003: SQLite runtime queries resolve dialect-correct tables', () => {
  // API-DB-PROVIDER-031 — Site 1 (LOUD). `inviteUser` → `findOrCreateInvitedUser` →
  // `findUserByEmail` is the FIRST query the endpoint runs. A throw there is caught by
  // the handler and returned as a 500 `INTERNAL_ERROR`, so the operator would see a
  // generic failure with no hint that the cause is dialect resolution. PostgreSQL
  // control: `API-AUTH-ADMIN-INVITE-001` in
  // `specs/user-management/admin-user-management/invite-user.spec.ts`.
  test(
    'API-DB-PROVIDER-031: on SQLite, an admin can issue an invitation — invite-user returns 200 and persists the token',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request, signIn, executeQuery }) => {
      // GIVEN: a SQLite app with email/password auth and a bootstrapped admin —
      // the zero-config shape a self-hoster gets out of the box.
      await startServerWithSchema(
        {
          name: 'sqlite-invite-user',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          databaseEngine: 'sqlite',
          adminBootstrap: {
            email: ADMIN_EMAIL,
            password: ADMIN_PASSWORD,
            name: ADMIN_NAME,
          },
        }
      )
      await signIn({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD })

      // WHEN: the admin invites a new customer — no password, the passwordless
      // onboarding path.
      const response = await request.post('/api/auth/admin/invite-user', {
        data: {
          email: 'invitee@sqlite-test.example.com',
          name: 'SQLite Invitee',
          role: 'member',
        },
      })

      // THEN: the invitation is issued, exactly as it is on PostgreSQL.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body).toHaveProperty('invitationSent', true)
      expect(body.user).toHaveProperty('email', 'invitee@sqlite-test.example.com')

      // AND (at-rest): the single-use token row landed in the SQLite verification
      // table — `auth_verification`, NOT `auth.verification`. This is the assertion
      // that pins the dialect: an endpoint that returned 200 without writing the
      // token would still fail here.
      const tokenRows = await executeQuery(
        `SELECT identifier FROM auth_verification WHERE identifier LIKE 'invitation:%'`
      )
      expect(tokenRows.rows).toHaveLength(1)
    }
  )

  // API-DB-PROVIDER-032 — Site 3 (SILENT). The whole `logActivity` effect
  // (`query-helpers/activity-log-helpers.ts`) discards its own failure: an
  // insert into a table SQLite does not have would leave the record create
  // returning 201 and the audit trail empty, with no other symptom. PostgreSQL
  // control: `API-ACTIVITY-LIST-*` in
  // `specs/analytics/activity-logging/list-activity-logs.spec.ts`.
  test(
    'API-DB-PROVIDER-032: on SQLite, creating a record writes an activity-log row that GET /api/activity lists',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a SQLite app with auth and the shared `tasks` table, plus a
      // signed-in user whose CRUD is the thing being audited.
      await startServerWithSchema(
        {
          name: 'sqlite-activity-write',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [tasksTable],
        },
        { databaseEngine: 'sqlite' }
      )
      await createAuthenticatedUser({
        email: 'auditor@sqlite-test.example.com',
        password: 'Auditor123!',
        name: 'SQLite Auditor',
      })

      // WHEN: the user creates a record through the records API.
      const createResponse = await request.post('/api/tables/1/records', {
        data: { fields: { title: 'Audited task', done: false } },
      })
      expect(createResponse.status()).toBe(201)

      // THEN (at-rest): a row exists in the SQLite audit table —
      // `system_activity_logs`, NOT `system.activity_logs`. This is the
      // load-bearing assertion: `logActivity` swallows its own failure, so the
      // 201 above is emitted whether or not the audit write succeeded.
      const rows = await executeQuery(
        `SELECT action, table_name FROM system_activity_logs WHERE table_name = 'tasks'`
      )
      expect(rows.rows).toHaveLength(1)
      expect(rows.rows[0]?.action).toBe('create')

      // AND (HTTP): the same row is visible through the operator-facing list.
      const listResponse = await request.get('/api/activity')
      expect(listResponse.status()).toBe(200)
      const list = await listResponse.json()
      const activities = (list.activities ?? []) as ReadonlyArray<{
        action?: string
        tableName?: string
      }>
      expect(activities.some((a) => a.action === 'create' && a.tableName === 'tasks')).toBe(true)
    }
  )

  // API-DB-PROVIDER-033 — Site 2 (LOUD). `getActivityById`
  // (`table-queries/activity-queries.ts`) `leftJoin`s the users table. A failure
  // there becomes an `ActivityDatabaseError`, which the handler answers through the
  // canonical envelope as 500 `INTERNAL_ERROR` (`activity-feed-routes.ts`,
  // `toErrorResponse`).
  //
  // The row is seeded DIRECTLY rather than produced by a record create, so this
  // criterion is independent of the write path API-DB-PROVIDER-032 covers.
  // PostgreSQL control: `API-ACTIVITY-DETAILS-001` in
  // `specs/analytics/activity-logging/get-activity-details.spec.ts`, which seeds
  // `system.activity_logs` the same way.
  test(
    'API-DB-PROVIDER-033: on SQLite, GET /api/activity/:id joins the auth user table and returns the actor metadata',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a SQLite app with auth, a signed-in user, and one activity row
      // seeded against that user so the JOIN has a counterpart to resolve.
      await startServerWithSchema(
        {
          name: 'sqlite-activity-read',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [tasksTable],
        },
        { databaseEngine: 'sqlite' }
      )
      const { user } = await createAuthenticatedUser({
        email: 'reader@sqlite-test.example.com',
        password: 'Reader123!',
        name: 'SQLite Reader',
      })

      // `GetActivityById` rejects anything that is not a UUID before touching the
      // database (`use-cases/activity/programs.ts`), so the seeded id must be a real
      // UUID or the spec would assert a 400 by accident.
      const activityId = crypto.randomUUID()
      await executeQuery(
        `INSERT INTO system_activity_logs
           (id, created_at, user_id, action, table_name, table_id, record_id, changes)
         VALUES (?, ?, ?, 'create', 'tasks', '1', '1', ?)`,
        [activityId, Date.now(), user.id, JSON.stringify({ after: { title: 'Seeded task' } })]
      )

      // WHEN: the detail endpoint is read.
      const response = await request.get(`/api/activity/${activityId}`)

      // THEN: 200 with the JOINed actor metadata — the query resolved
      // `auth_user`, not `auth.user`. Asserting the user BLOCK (not just the
      // status) is what makes the leftJoin the thing under test: a handler that
      // returned 200 with an empty actor would still be wrong.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body).toHaveProperty('action', 'create')
      expect(body.user).toEqual(
        expect.objectContaining({
          id: user.id,
          email: 'reader@sqlite-test.example.com',
          name: 'SQLite Reader',
        })
      )
    }
  )

  // API-DB-PROVIDER-034 — Site 4a (SILENT). `runApprovalMirror`
  // (`routes/agents/effect-runner.ts`) discards the result of
  // `insertApprovalRow` (`repositories/ai/approval-repository-live.ts`) by
  // design, so a database failure never affects the agent runtime. A mirror that
  // never landed would leave the approval audit table empty while the API keeps
  // returning a correct 202. PostgreSQL control: `APP-AI-AGENT-APPROVAL-002` in
  // `specs/ai/agents/approval.spec.ts`, which asserts the same row.
  test(
    'API-DB-PROVIDER-034: on SQLite, a pending agent approval is mirrored into system_automation_approval_requests',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      // GIVEN: a SQLite app with an agent whose every action needs approval.
      await startServerWithSchema(
        {
          name: 'sqlite-approval-mirror',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tickets',
              fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
            },
          ],
          agents: [
            {
              name: 'guarded-bot',
              role: 'member' as const,
              systemPrompt: 'Guarded agent.',
              tools: { tables: ['tickets'], actions: ['record.read' as const] },
              approval: { mode: 'all' as const, timeout: 3600 },
            },
          ],
        },
        { databaseEngine: 'sqlite' }
      )
      // Invoking an agent needs a session (APP-AI-AGENT-PERMS-012); the subject
      // here is the dialect-correct mirror table, not who may call.
      await createAuthenticatedMember({ email: 'member@example.com' })
      await ai.seedResponse('read', 'Reading tickets.')

      // WHEN: the agent attempts a gated action.
      const response = await request.post('/api/agents/guarded-bot/execute', {
        data: { action: 'record.read', table: 'tickets' },
      })

      // THEN: the action is held for approval...
      expect(response.status()).toBe(202)
      const { approvalId } = await response.json()
      expect(approvalId).toBeDefined()

      // ...AND (at-rest) the mirror row exists in the SQLite approval table —
      // `system_automation_approval_requests`, NOT the schema-qualified pg
      // name. The 202 above is emitted regardless of the mirror, so this is
      // the only assertion that can observe the swallowed write.
      const rows = await executeQuery(
        `SELECT status FROM system_automation_approval_requests WHERE id = ?`,
        [approvalId]
      )
      expect(rows.rows).toHaveLength(1)
      expect(rows.rows[0]?.status).toBe('pending')
    }
  )

  // API-DB-PROVIDER-035 — Site 4b. A decision keeps the id of whoever took it
  // (`decidedById`), and `GET /api/activity` reads her name and address from
  // her account: `withDecisionAuthors`
  // (`src/application/use-cases/agents/decision-authors.ts`) through
  // `lookupUserIdentities`
  // (`src/infrastructure/database/repositories/ai/approval-repository-live.ts`),
  // which must select from `auth_user` on SQLite. An account it does not find
  // gives `actor: null`, so the observable channel is `entries[].actor.email`.
  // PostgreSQL control: `APP-AI-AGENT-APPROVAL-012` in
  // `specs/ai/agents/approval.spec.ts`, which asserts exactly this field.
  test(
    'API-DB-PROVIDER-035: on SQLite, approving an agent action attributes the decision to the approver’s real email',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedAdmin }) => {
      // GIVEN: a SQLite app with a gated agent and a signed-in admin approver.
      await startServerWithSchema(
        {
          name: 'sqlite-approver-email',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tickets',
              fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
            },
          ],
          agents: [
            {
              name: 'logged-bot',
              role: 'member' as const,
              systemPrompt: 'Logged agent.',
              tools: { tables: ['tickets'], actions: ['record.update' as const] },
              approval: { mode: 'all' as const, timeout: 3600 },
            },
          ],
        },
        { databaseEngine: 'sqlite' }
      )
      await createAuthenticatedAdmin({
        email: 'approver@sqlite-test.example.com',
        password: 'AdminPass123!',
        name: 'SQLite Approver',
      })
      await ai.seedResponse('update', 'Updating ticket.')

      // WHEN: the gated action is raised and the admin approves it.
      const execResponse = await request.post('/api/agents/logged-bot/execute', {
        data: { action: 'record.update', table: 'tickets', recordId: 1 },
      })
      expect(execResponse.status()).toBe(202)
      const { approvalId } = await execResponse.json()

      const approveResponse = await request.post(
        `/api/agents/logged-bot/approvals/${String(approvalId)}/approve`
      )
      expect(approveResponse.status()).toBe(200)

      // THEN: the decision entry names the approver by their real email — resolved
      // from `auth_user`. An empty string here would mean the audit trail cannot say
      // who allowed the action, which is the whole point of recording it.
      const activityResponse = await request.get('/api/activity')
      expect(activityResponse.status()).toBe(200)
      const activity = await activityResponse.json()
      expect(activity.entries).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            action: 'approval.approved',
            actor: expect.objectContaining({ email: 'approver@sqlite-test.example.com' }),
          }),
        ])
      )
    }
  )

  // ==========================================================================
  // @regression — ONE consolidated SQLite journey across all four call sites.
  //
  // All four sites are exercised live on a single server, because none of them
  // can crash the boot: they would fail at request time.
  // ==========================================================================
  test(
    'API-DB-PROVIDER-RUNTIME-QUERY-REGRESSION: on SQLite, invitations, activity audit and agent approvals all resolve their tables',
    { tag: ['@regression', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request, signIn, ai, executeQuery }) => {
      // One SQLite server carrying every surface the four call sites touch:
      // auth (invitations), a dynamic table (activity audit) and a gated agent
      // (approval mirror + approver lookup).
      await startServerWithSchema(
        {
          name: 'sqlite-runtime-query-journey',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            tasksTable,
            {
              id: 2,
              name: 'tickets',
              fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
            },
          ],
          agents: [
            {
              name: 'journey-bot',
              role: 'member' as const,
              systemPrompt: 'Journey agent.',
              tools: { tables: ['tickets'], actions: ['record.update' as const] },
              approval: { mode: 'all' as const, timeout: 3600 },
            },
          ],
        },
        {
          databaseEngine: 'sqlite',
          adminBootstrap: {
            email: ADMIN_EMAIL,
            password: ADMIN_PASSWORD,
            name: ADMIN_NAME,
          },
        }
      )
      await signIn({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD })

      await test.step('API-DB-PROVIDER-031: invite-user returns 200 and persists the token to auth_verification', async () => {
        const response = await request.post('/api/auth/admin/invite-user', {
          data: {
            email: 'journey-invitee@sqlite-test.example.com',
            name: 'Journey Invitee',
            role: 'member',
          },
        })
        expect(response.status()).toBe(200)
        expect(await response.json()).toHaveProperty('invitationSent', true)

        const tokenRows = await executeQuery(
          `SELECT identifier FROM auth_verification WHERE identifier LIKE 'invitation:%'`
        )
        expect(tokenRows.rows).toHaveLength(1)
      })

      await test.step('API-DB-PROVIDER-032: a record create writes an audit row to system_activity_logs', async () => {
        const createResponse = await request.post('/api/tables/1/records', {
          data: { fields: { title: 'Journey task', done: false } },
        })
        expect(createResponse.status()).toBe(201)

        const rows = await executeQuery(
          `SELECT action FROM system_activity_logs WHERE table_name = 'tasks'`
        )
        expect(rows.rows).toHaveLength(1)
        expect(rows.rows[0]?.action).toBe('create')
      })

      await test.step('API-DB-PROVIDER-033: GET /api/activity/:id joins auth_user and returns the actor metadata', async () => {
        // Read the id back from the row the previous step wrote, so this step
        // exercises the read path against a row the WRITE path produced —
        // the end-to-end shape the standalone @spec deliberately splits apart.
        const idRow = await executeQuery(
          `SELECT id FROM system_activity_logs WHERE table_name = 'tasks' LIMIT 1`
        )
        const activityId = String(idRow.rows[0]?.id)

        const response = await request.get(`/api/activity/${activityId}`)
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body).toHaveProperty('action', 'create')
        expect(body.user).toEqual(expect.objectContaining({ email: ADMIN_EMAIL, name: ADMIN_NAME }))
      })

      await test.step('API-DB-PROVIDER-034 + API-DB-PROVIDER-035: the approval mirror lands and the decision names the approver', async () => {
        await ai.seedResponse('update', 'Updating ticket.')

        const execResponse = await request.post('/api/agents/journey-bot/execute', {
          data: { action: 'record.update', table: 'tickets', recordId: 1 },
        })
        expect(execResponse.status()).toBe(202)
        const { approvalId } = await execResponse.json()

        // 034 — the mirror row exists in the SQLite approval table.
        const pendingRows = await executeQuery(
          `SELECT status FROM system_automation_approval_requests WHERE id = ?`,
          [approvalId]
        )
        expect(pendingRows.rows).toHaveLength(1)
        expect(pendingRows.rows[0]?.status).toBe('pending')

        // 035 — the decision is attributed to the approver's real email.
        const approveResponse = await request.post(
          `/api/agents/journey-bot/approvals/${String(approvalId)}/approve`
        )
        expect(approveResponse.status()).toBe(200)

        const activityResponse = await request.get('/api/activity')
        expect(activityResponse.status()).toBe(200)
        const activity = await activityResponse.json()
        expect(activity.entries).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              action: 'approval.approved',
              actor: expect.objectContaining({ email: ADMIN_EMAIL }),
            }),
          ])
        )
      })
    }
  )
})
