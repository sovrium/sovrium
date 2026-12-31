/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { auditLogListResponseSchema } from '@/domain/models/api/admin/audit-log'
import { adminInvitationsListResponseSchema } from '@/domain/models/api/admin/invitations/lifecycle'
import { adminOrganisationGraphResponseSchema } from '@/domain/models/api/admin/organisation'
import {
  adminUsersDirectoryResponseSchema,
  usersOverviewResponseSchema,
} from '@/domain/models/api/admin/users'
import { test, expect } from '@/specs/fixtures'
import { MCP_AUTH, asApiKey } from '@/specs/fixtures/mcp'
import {
  ADMIN_PERSON,
  VIEWER_PERSON,
  bootAdmin,
  callJson,
  expectAdminOffered,
  expectHiddenAndRefusedForLesserRoles,
  jsonOf,
  mintLesserKeys,
  readAuditOf,
  rpcErrorOf,
} from './_helpers'

/**
 * E2E Tests for People and Access Reads over MCP
 *
 * Source: docs/user-stories/as-developer/ai/mcp/server-admin-parity.md
 * Decision: DEC-292 (inventory, naming, exclusions, redaction and audit parity)
 *
 *   crm_admin_users_overview       → GET /api/admin/users/overview   (audited: user.overview.queried)
 *   crm_admin_users_list           → GET /api/admin/users            (not audited, as the route)
 *   crm_admin_invitations_list     → GET /api/admin/invitations      (not audited, as the route)
 *   crm_admin_roles_list           → GET /api/admin/roles            (not audited, as the route)
 *   crm_admin_organisation_graph   → GET /api/admin/organisation/graph (not audited, as the route)
 *   crm_admin_audit_log_list       → GET /api/admin/audit-log        (not audited, as the route)
 *
 * Every tool answers the route's own JSON body, so the assertions decode the
 * tool text against the route's wire schema. The roles list is also compared
 * with the route's own answer, key for key: the tool and the endpoint are one
 * registry entry, and that equality is the parity the tool promises.
 */

const PEOPLE_TOOLS = [
  'crm_admin_users_overview',
  'crm_admin_users_list',
  'crm_admin_invitations_list',
  'crm_admin_roles_list',
  'crm_admin_groups_list',
  'crm_admin_organisation_graph',
  'crm_admin_audit_log_list',
] as const

/**
 * A CRM with one ordinary table. `invoices` is the POSITIVE CONTROL
 * for every absence below, and the one resource the organisation graph must
 * draw a node for.
 */
const PEOPLE_APP = {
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
} as const

test.describe('US-AI-MCP-SERVER-ADMIN-PARITY-PEOPLE: People and access reads', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-ADMINP-PEOPLE-001: an admin credential is offered the people and access read tools, each read-only',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the CRM with MCP on and the default MCP_EXPOSE_INTERNALS
      await startServerWithSchema(PEOPLE_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })

      // WHEN: the admin credential lists its tools
      await mcpClient.connect('http', asApiKey(adminKey))
      const { tools } = await mcpClient.listTools()

      // THEN: every people and access read is offered by their exact names,
      // each marked read-only, non-destructive and idempotent
      expectAdminOffered(mcpClient, tools, PEOPLE_TOOLS)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-PEOPLE-002: the users overview counts the people of the instance by role, in the users overview shape',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: three people — a member, a viewer and the admin
      await startServerWithSchema(PEOPLE_APP, { env: { MCP_ENABLED: 'true' } })
      await mintLesserKeys({ createAuthenticatedMember, createAuthenticatedViewer, createApiKey })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin asks for the seven-day users overview
      const overview = decodeOrThrow(usersOverviewResponseSchema)(
        await callJson(mcpClient, 'crm_admin_users_overview', { period: '7d' })
      )

      // THEN: the three people are counted. How they split by role is asserted by -010 (DEC-319)
      expect(overview.totals.users).toBe(3)

      // AND: the seven-day period is bucketed by day, as the route buckets it
      expect(overview.series.interval).toBe('1d')
    }
  )

  test(
    'APP-AI-MCP-ADMINP-PEOPLE-003: the users list finds a person by name and echoes the applied search, in the directory shape',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: Omar Said (member), Lea Martin (viewer) and Ines Duval (admin)
      await startServerWithSchema(PEOPLE_APP, { env: { MCP_ENABLED: 'true' } })
      await mintLesserKeys({ createAuthenticatedMember, createAuthenticatedViewer, createApiKey })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin searches the directory for "Martin"
      const found = decodeOrThrow(adminUsersDirectoryResponseSchema)(
        await callJson(mcpClient, 'crm_admin_users_list', { q: 'Martin' })
      )

      // THEN: exactly Lea, with her role, and the applied term echoed back
      expect(found.users.map((user) => [user.email, user.role])).toEqual([
        [VIEWER_PERSON.email, 'viewer'],
      ])
      expect(found.total).toBe(1)
      expect(found.appliedQuery).toBe('Martin')

      // WHEN: the admin lists everyone sorted by email
      const everyone = decodeOrThrow(adminUsersDirectoryResponseSchema)(
        await callJson(mcpClient, 'crm_admin_users_list', { sort: 'email', order: 'asc' })
      )

      // THEN: all three, in email order
      expect(everyone.users.map((user) => user.email)).toEqual([
        ADMIN_PERSON.email,
        VIEWER_PERSON.email,
        'omar@crm.example',
      ])
    }
  )

  test(
    'APP-AI-MCP-ADMINP-PEOPLE-004: the invitations list answers a pending invitation with its role and issuer and never its token',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      mcpClient,
      mailpit,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: the admin has invited a new colleague as a member
      await startServerWithSchema(PEOPLE_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      const newcomer = mailpit.email('noah')
      const invited = await page.request.post('/api/auth/admin/invite-user', {
        data: { email: newcomer, name: 'Noah Bernard', role: 'member' },
      })
      expect(invited.status()).toBe(200)
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin asks what is outstanding
      const result = await mcpClient.callTool('crm_admin_invitations_list', {})
      const pending = decodeOrThrow(adminInvitationsListResponseSchema)(jsonOf(result))

      // THEN: the invitation is there, described well enough to act on
      expect(pending.items.map((item) => [item.email, item.role, item.invitedBy])).toEqual([
        [newcomer, 'member', ADMIN_PERSON.email],
      ])
      expect(pending.items[0]!.status).toBe('pending')

      // AND: the bearer token the invitee received is nowhere in the answer —
      // the same redaction the route applies, asserted on the serialized result
      expect(JSON.stringify(result)).not.toContain('invitation:')
    }
  )

  test(
    'APP-AI-MCP-ADMINP-PEOPLE-005: the roles list answers the assignable roles exactly as the roles endpoint answers them',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: an app that declares one role of its own beside the built-in ladder
      await startServerWithSchema(
        {
          ...PEOPLE_APP,
          auth: {
            ...MCP_AUTH,
            roles: [{ name: 'accountant', level: 40, description: 'Reads and books invoices.' }],
          },
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads the roles over MCP
      const roles = (await callJson(mcpClient, 'crm_admin_roles_list')) as {
        readonly roles: ReadonlyArray<{ readonly name: string }>
        readonly total: number
      }

      // THEN: the declared role is assignable beside the built-in ones
      const names = roles.roles.map((role) => role.name)
      expect(names).toEqual(expect.arrayContaining(['accountant', 'admin', 'member', 'viewer']))
      expect(roles.total).toBe(names.length)

      // AND: the answer is the roles endpoint's body, key for key — one
      // registry entry serves both, so parity is the contract
      const fromRoute = await (await page.request.get('/api/admin/roles')).json()
      expect(roles).toEqual(fromRoute)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-PEOPLE-006: the organisation graph answers who can reach which resource, in the organisation graph shape',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the CRM with one table and its admin
      await startServerWithSchema(PEOPLE_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads the organisation graph
      const graph = decodeOrThrow(adminOrganisationGraphResponseSchema)(
        await callJson(mcpClient, 'crm_admin_organisation_graph')
      )
      const labelsOf = (kind: string): ReadonlyArray<string> =>
        graph.nodes.filter((node) => node.kind === kind).map((node) => node.label)

      // THEN: the table, the built-in roles and the admin are nodes of it. A
      // role node is looked up by its id, which carries the role's name; its
      // label is the word the console uses for it, in the console's language.
      const ids = new Set(graph.nodes.map((node) => node.id))
      expect(labelsOf('table')).toContain('invoices')
      for (const role of ['admin', 'member', 'viewer']) {
        expect(ids.has(`role:${role}`), `role node ${role}`).toBe(true)
      }
      expect(labelsOf('person')).toContain(ADMIN_PERSON.name)

      // AND: every edge joins two nodes the graph declares
      expect(graph.edges.filter((edge) => !ids.has(edge.from) || !ids.has(edge.to))).toEqual([])
    }
  )

  test(
    'APP-AI-MCP-ADMINP-PEOPLE-007: the audit log list answers the admin trail filtered by action, and reading it records nothing',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the admin has read the users overview once over MCP
      await startServerWithSchema(PEOPLE_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminId, adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))
      await mcpClient.callTool('crm_admin_users_overview', {})

      // WHEN: the admin asks the audit log for that action, by that actor
      const readTrail = async () =>
        decodeOrThrow(auditLogListResponseSchema)(
          await callJson(mcpClient, 'crm_admin_audit_log_list', {
            actorId: adminId,
            action: 'user.overview.queried',
          })
        )
      const first = await readTrail()

      // THEN: exactly that one read, stamped as having come through MCP
      expect(first.items.map((entry) => [entry.action, entry.transport])).toEqual([
        ['user.overview.queried', 'mcp'],
      ])

      // AND: reading the trail did not grow it — a second read answers the same one entry
      const second = await readTrail()
      expect(second.items.map((entry) => entry.id)).toEqual(first.items.map((entry) => entry.id))
    }
  )

  test(
    'APP-AI-MCP-ADMINP-PEOPLE-008: member and viewer credentials are not offered the people reads and are refused by name without a person in the answer',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      mcpClient,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: member, viewer and admin keys — the admin last, so the page
      // session reading the audit log is theirs
      await startServerWithSchema(PEOPLE_APP, { env: { MCP_ENABLED: 'true' } })
      const keys = await mintLesserKeys({
        createAuthenticatedMember,
        createAuthenticatedViewer,
        createApiKey,
      })
      const { adminId } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })

      // WHEN: each lesser credential lists its tools and calls every people read by name
      // THEN: none is offered, every call is refused, and no refusal names the admin
      await expectHiddenAndRefusedForLesserRoles(mcpClient, keys, {
        calls: PEOPLE_TOOLS.map((name) => [name, {}] as const),
        positiveControl: 'crm_invoices_list',
        secrets: [ADMIN_PERSON.email, ADMIN_PERSON.name],
      })

      // AND: no read was recorded for anyone — the refused calls read nothing
      expect(await readAuditOf(page.request, adminId)).toEqual([])
    }
  )

  test(
    'APP-AI-MCP-ADMINP-PEOPLE-009: the users overview writes the event its endpoint writes, over MCP, and the other people reads write none',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: an admin connected with their own API key
      await startServerWithSchema(PEOPLE_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminId, adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin calls each people read once
      for (const name of PEOPLE_TOOLS) {
        await mcpClient.callTool(name, {})
      }

      // THEN: exactly one read event — the users overview, the only one of the
      // people routes that writes one — attributed to the key owner, stamped mcp
      const audit = await readAuditOf(page.request, adminId)
      expect(audit.map((entry) => [entry.action, entry.result, entry.transport])).toEqual([
        ['user.overview.queried', 'success', 'mcp'],
      ])
      expect(audit[0]!.resource.type).toBe('user')
    }
  )

  test(
    'APP-AI-MCP-ADMINP-PEOPLE-010: the users overview counts each person under the role they hold, the viewer as a viewer, and a pending invitation apart',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      mcpClient,
      mailpit,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: three people — a member, a viewer and the admin — and an
      // invitation the admin sent that nobody has accepted yet
      await startServerWithSchema(PEOPLE_APP, { env: { MCP_ENABLED: 'true' } })
      await mintLesserKeys({ createAuthenticatedMember, createAuthenticatedViewer, createApiKey })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      const invited = await page.request.post('/api/auth/admin/invite-user', {
        data: { email: mailpit.email('noah'), name: 'Noah Bernard', role: 'member' },
      })
      expect(invited.status()).toBe(200)
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin asks for the seven-day users overview
      const overview = decodeOrThrow(usersOverviewResponseSchema)(
        await callJson(mcpClient, 'crm_admin_users_overview', { period: '7d' })
      )

      // THEN: each person is counted under the role they hold — the viewer as a
      // viewer, not as a member — among every role the app can assign
      const countOf = (role: string) =>
        overview.totals.roles.find((row) => row.name === role)?.count
      expect(countOf('admin')).toBe(1)
      expect(countOf('member')).toBe(1)
      expect(countOf('viewer')).toBe(1)
      expect(countOf('operator')).toBe(0)

      // AND: the invitation is counted apart, not as a person, and the role
      // counts add up to the three people
      expect(overview.totals.invited).toBe(1)
      expect(overview.totals.without_role).toBe(0)
      expect(overview.totals.users).toBe(3)

      // AND: the totals are the endpoint's own, key for key
      const fromRoute = decodeOrThrow(usersOverviewResponseSchema)(
        await (await page.request.get('/api/admin/users/overview?period=7d')).json()
      )
      expect(overview.totals).toEqual(fromRoute.totals)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-PEOPLE-011: on SQLite, the audit log list answers a role change with its details as an object, as it does on PostgreSQL',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      signUp,
      signIn,
      adminSetRole,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: an instance on SQLite — the engine a self-hosted install runs
      // when no DATABASE_URL is set — whose admin demotes a new account to
      // viewer, so the trail holds an entry carrying details (the role the
      // account had, and the role it now holds). SQLite stores those details as
      // JSON text; PostgreSQL as jsonb.
      await startServerWithSchema(PEOPLE_APP, {
        env: { MCP_ENABLED: 'true' },
        databaseEngine: 'sqlite',
      })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      const lea = await signUp(VIEWER_PERSON)
      await signIn({ email: ADMIN_PERSON.email, password: ADMIN_PERSON.password })
      await adminSetRole(lea.user.id, 'viewer')
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin asks the audit log tool for role changes
      const response = await mcpClient.callToolRaw('crm_admin_audit_log_list', {
        action: 'user.role.changed',
      })

      // THEN: the tool answers — no "Failed to build audit-log response" error
      expect(rpcErrorOf(response)).toBeUndefined()

      // AND: the one role change reads its details as an object, the same
      // reading the PostgreSQL engine gives
      const trail = decodeOrThrow(auditLogListResponseSchema)(
        await callJson(mcpClient, 'crm_admin_audit_log_list', { action: 'user.role.changed' })
      )
      expect(trail.items.map((entry) => [entry.resource.id, entry.metadata])).toEqual([
        [lea.user.id, { previousRole: 'member', role: 'viewer' }],
      ])
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-ADMINP-PEOPLE-REGRESSION: an admin reviews who has access over MCP while member and viewer credentials see none of it',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      mcpClient,
      mailpit,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      createApiKey,
      signUp,
      signIn,
      adminSetRole,
    }) => {
      // GIVEN: three people, a pending invitation, the admin connected
      await startServerWithSchema(PEOPLE_APP, { env: { MCP_ENABLED: 'true' } })
      const keys = await mintLesserKeys({
        createAuthenticatedMember,
        createAuthenticatedViewer,
        createApiKey,
      })
      const { adminId, adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      const newcomer = mailpit.email('noah')
      await page.request.post('/api/auth/admin/invite-user', {
        data: { email: newcomer, name: 'Noah Bernard', role: 'member' },
      })
      let overview: typeof usersOverviewResponseSchema.Type

      await test.step('APP-AI-MCP-ADMINP-PEOPLE-008: member and viewer credentials are not offered the people reads and are refused by name', async () => {
        await expectHiddenAndRefusedForLesserRoles(mcpClient, keys, {
          calls: PEOPLE_TOOLS.map((name) => [name, {}] as const),
          positiveControl: 'crm_invoices_list',
          secrets: [ADMIN_PERSON.email, newcomer],
        })
        expect(await readAuditOf(page.request, adminId)).toEqual([])
      })

      await mcpClient.connect('http', asApiKey(adminKey))

      await test.step('APP-AI-MCP-ADMINP-PEOPLE-001: an admin credential is offered the people and access read tools', async () => {
        const { tools } = await mcpClient.listTools()
        expectAdminOffered(mcpClient, tools, PEOPLE_TOOLS)
      })

      await test.step('APP-AI-MCP-ADMINP-PEOPLE-002: the users overview counts the people of the instance by role', async () => {
        overview = decodeOrThrow(usersOverviewResponseSchema)(
          await callJson(mcpClient, 'crm_admin_users_overview', { period: '7d' })
        )
        expect(overview.totals.users).toBe(3)
        expect(overview.series.interval).toBe('1d')
      })

      await test.step('APP-AI-MCP-ADMINP-PEOPLE-010: the users overview counts each person under their role and the invitation apart', () => {
        const countOf = (role: string) =>
          overview.totals.roles.find((row) => row.name === role)?.count
        expect([countOf('admin'), countOf('member'), countOf('viewer')]).toEqual([1, 1, 1])
        expect(overview.totals.invited).toBe(1)
        expect(overview.totals.without_role).toBe(0)
      })

      await test.step('APP-AI-MCP-ADMINP-PEOPLE-003: the users list finds a person by name and echoes the applied search', async () => {
        const found = decodeOrThrow(adminUsersDirectoryResponseSchema)(
          await callJson(mcpClient, 'crm_admin_users_list', { q: 'Martin' })
        )
        expect(found.users.map((user) => user.email)).toEqual([VIEWER_PERSON.email])
        expect(found.appliedQuery).toBe('Martin')
      })

      await test.step('APP-AI-MCP-ADMINP-PEOPLE-004: the invitations list answers a pending invitation and never its token', async () => {
        const result = await mcpClient.callTool('crm_admin_invitations_list', {})
        const pending = decodeOrThrow(adminInvitationsListResponseSchema)(jsonOf(result))
        expect(pending.items.map((item) => item.email)).toEqual([newcomer])
        expect(JSON.stringify(result)).not.toContain('invitation:')
      })

      await test.step('APP-AI-MCP-ADMINP-PEOPLE-005: the roles list answers the assignable roles as the roles endpoint does', async () => {
        const roles = await callJson(mcpClient, 'crm_admin_roles_list')
        expect(roles).toEqual(await (await page.request.get('/api/admin/roles')).json())
      })

      await test.step('APP-AI-MCP-ADMINP-PEOPLE-006: the organisation graph answers who can reach which resource', async () => {
        const graph = decodeOrThrow(adminOrganisationGraphResponseSchema)(
          await callJson(mcpClient, 'crm_admin_organisation_graph')
        )
        expect(
          graph.nodes.filter((node) => node.kind === 'table').map((node) => node.label)
        ).toContain('invoices')
      })

      await test.step('APP-AI-MCP-ADMINP-PEOPLE-009: the users overview writes its endpoint event over MCP and the other people reads write none', async () => {
        const audit = await readAuditOf(page.request, adminId)
        expect(audit.map((entry) => [entry.action, entry.transport])).toEqual([
          ['user.overview.queried', 'mcp'],
        ])
      })

      await test.step('APP-AI-MCP-ADMINP-PEOPLE-007: the audit log list answers the admin trail filtered by action', async () => {
        const trail = decodeOrThrow(auditLogListResponseSchema)(
          await callJson(mcpClient, 'crm_admin_audit_log_list', {
            actorId: adminId,
            action: 'user.overview.queried',
          })
        )
        expect(trail.items).toHaveLength(1)
        expect(trail.items.every((entry) => entry.transport === 'mcp')).toBe(true)
      })

      await test.step("APP-AI-MCP-ADMINP-PEOPLE-REGRESSION-2: the totals the admin read over MCP are the endpoint's own, key for key", async () => {
        // Runs after the audit steps: the route read writes its own event.
        const fromRoute = decodeOrThrow(usersOverviewResponseSchema)(
          await (await page.request.get('/api/admin/users/overview?period=7d')).json()
        )
        expect(overview.totals).toEqual(fromRoute.totals)
      })

      await test.step('APP-AI-MCP-ADMINP-PEOPLE-REGRESSION-3 + APP-AI-MCP-ADMINP-PEOPLE-011: on SQLite, the audit log list answers a role change with its details as an object', async () => {
        // A second instance, on SQLite: its first boot in this test, so an
        // empty database of its own. Its `metadata` column is TEXT.
        await startServerWithSchema(PEOPLE_APP, {
          env: { MCP_ENABLED: 'true' },
          databaseEngine: 'sqlite',
        })
        const { adminKey: sqliteAdminKey } = await bootAdmin({
          createAuthenticatedAdmin,
          createApiKey,
        })
        const lea = await signUp(VIEWER_PERSON)
        await signIn({ email: ADMIN_PERSON.email, password: ADMIN_PERSON.password })
        await adminSetRole(lea.user.id, 'viewer')
        await mcpClient.connect('http', asApiKey(sqliteAdminKey))

        expect(
          rpcErrorOf(
            await mcpClient.callToolRaw('crm_admin_audit_log_list', { action: 'user.role.changed' })
          )
        ).toBeUndefined()
        const trail = decodeOrThrow(auditLogListResponseSchema)(
          await callJson(mcpClient, 'crm_admin_audit_log_list', { action: 'user.role.changed' })
        )
        expect(trail.items.map((entry) => [entry.resource.id, entry.metadata])).toEqual([
          [lea.user.id, { previousRole: 'member', role: 'viewer' }],
        ])
      })
    }
  )
})
