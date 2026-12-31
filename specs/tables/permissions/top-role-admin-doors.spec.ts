/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables } from '@/specs/fixtures'
import { MCP_AUTH, asApiKey } from '@/specs/fixtures/mcp'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the app's top role at every admin door
 *
 * Source: docs/user-stories/as-developer/tables/permissions/top-role-admin-doors.md
 * User Story: US-TABLES-PERMISSIONS-TOP-ROLE-ADMIN-DOORS
 *
 * The ruling: the built-in `admin` and the app's top role (`resolveAdminRole`)
 * are ALWAYS admin-equivalent — `isAdminEquivalent(role, app)`. Every data or
 * admin door therefore lets the top role through exactly where it lets `admin`
 * through.
 *
 * Each test below takes ONE door: the top custom role (`engineer`, level 80)
 * gets what `admin` gets, and an ordinary `member` is still refused (the control).
 *
 * Out of scope on purpose: the operator-console tier (`/_admin`,
 * `/api/admin/*` route reachability, health detail), which follows its own
 * dashboard-tier rule.
 */

/** The app's role ladder: `engineer` is the strictly highest custom role at the admin's level. */
const TOP_ROLE_AUTH = {
  strategies: [{ type: 'emailAndPassword' as const }],
  roles: [
    { name: 'engineer', level: 80 },
    { name: 'staff', level: 20 },
  ],
}

const PASSWORD = 'TopRolePass123!'

type DoorFixtures = Parameters<Parameters<typeof test>[2]>[0]

/** `?from=…&to=…` covering the last week, as the analytics read endpoints require. */
const lastWeek = (): string => {
  const now = new Date()
  const from = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString()
  return `from=${from}&to=${now.toISOString()}`
}

// ---------------------------------------------------------------------------
// Door 001 — the table-permission admin override
// ---------------------------------------------------------------------------

const expectTableGrantOverride = async (
  {
    request,
    startServerWithSchema,
    createAuthenticatedEngineer,
    createAuthenticatedMember,
  }: Pick<
    DoorFixtures,
    | 'request'
    | 'startServerWithSchema'
    | 'createAuthenticatedEngineer'
    | 'createAuthenticatedMember'
  >,
  suffix = ''
): Promise<void> => {
  // GIVEN: a table whose every grant names `staff` only — not `admin`, not `engineer`
  await startServerWithSchema({
    name: 'top-role-doors',
    auth: TOP_ROLE_AUTH,
    tables: [
      {
        id: 11,
        name: 'invoices',
        fields: [{ id: 1, name: 'reference', type: 'single-line-text' }],
        permissions: {
          read: ['staff'],
          create: ['staff'],
          update: ['staff'],
          delete: ['staff'],
        },
      },
    ],
  } as never)

  // WHEN: the top role lists and creates invoices
  await createAuthenticatedEngineer({
    email: `engineer${suffix}@doors.example`,
    password: PASSWORD,
  })
  const created = await request.post('/api/tables/invoices/records', {
    data: { reference: `INV-${suffix || '0'}-001` },
  })
  const listed = await request.get('/api/tables/invoices/records')

  // THEN: the admin override admits the top role, exactly as it admits `admin`
  expect.soft(created.status(), 'top role creates through the admin override').toBe(201)
  expect.soft(listed.status(), 'top role reads through the admin override').toBe(200)

  // AND: an ordinary member, whom no grant names, is still refused
  await createAuthenticatedMember({ email: `member${suffix}@doors.example`, password: PASSWORD })
  expect((await request.get('/api/tables/invoices/records')).status()).toBe(404)
}

// ---------------------------------------------------------------------------
// Door 002 — comment moderation and pending comments
// ---------------------------------------------------------------------------

const expectCommentModeration = async (
  {
    request,
    startServerWithSchema,
    createAuthenticatedUser,
    createAuthenticatedEngineer,
    createAuthenticatedMember,
    signOut,
  }: Pick<
    DoorFixtures,
    | 'request'
    | 'startServerWithSchema'
    | 'createAuthenticatedUser'
    | 'createAuthenticatedEngineer'
    | 'createAuthenticatedMember'
    | 'signOut'
  >,
  suffix = ''
): Promise<void> => {
  // GIVEN: a moderated table carrying one pending guest comment
  await startServerWithSchema({
    name: 'top-role-doors',
    auth: TOP_ROLE_AUTH,
    tables: [
      {
        id: 12,
        name: 'posts',
        fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
        permissions: { read: 'all', create: 'authenticated', comment: 'all' },
        comments: { guestComments: true, moderation: 'manual' },
      },
    ],
  } as never)
  await createAuthenticatedUser({ email: `author${suffix}@doors.example`, password: PASSWORD })
  const post = await (
    await request.post('/api/tables/posts/records', { data: { title: 'Release notes' } })
  ).json()
  const recordId = String(post.id ?? post.data?.id)
  await signOut()
  const pending = await (
    await request.post(`/api/tables/posts/records/${recordId}/comments`, {
      data: { content: 'Awaiting review', guestName: 'Guest', guestEmail: 'guest@doors.example' },
    })
  ).json()
  expect(pending.status).toBe('pending')
  const commentId = String(pending.comment.id)

  // WHEN: the top role reads the thread, then moderates the comment
  await createAuthenticatedEngineer({
    email: `engineer${suffix}@doors.example`,
    password: PASSWORD,
  })
  const thread = await (
    await request.get(`/api/tables/posts/records/${recordId}/comments?limit=20`)
  ).json()
  const single = await request.get(`/api/tables/posts/records/${recordId}/comments/${commentId}`)

  // THEN: the pending comment is in the thread and readable by id, as for `admin`
  expect
    .soft(
      (thread.comments ?? []).some((c: { content?: string }) => c.content === 'Awaiting review'),
      'top role sees the pending comment in the thread'
    )
    .toBe(true)
  expect.soft(single.status(), 'top role reads the pending comment by id').toBe(200)

  // AND: an ordinary member cannot moderate it
  await createAuthenticatedMember({ email: `member${suffix}@doors.example`, password: PASSWORD })
  const memberPatch = await request.patch(
    `/api/tables/posts/records/${recordId}/comments/${commentId}`,
    { data: { status: 'approved' } }
  )
  expect(memberPatch.status()).toBe(404)

  // AND: the top role can
  await createAuthenticatedEngineer({
    email: `engineer-b${suffix}@doors.example`,
    password: PASSWORD,
  })
  const approved = await request.patch(
    `/api/tables/posts/records/${recordId}/comments/${commentId}`,
    { data: { status: 'approved' } }
  )
  expect.soft(approved.status(), 'top role moderates the comment').toBe(200)
}

// ---------------------------------------------------------------------------
// Door 003 — the `user_access` routes
// ---------------------------------------------------------------------------

const expectUserAccessRoutes = async (
  {
    request,
    startServerWithSchema,
    createAuthenticatedEngineer,
    createAuthenticatedMember,
  }: Pick<
    DoorFixtures,
    | 'request'
    | 'startServerWithSchema'
    | 'createAuthenticatedEngineer'
    | 'createAuthenticatedMember'
  >,
  suffix = ''
): Promise<void> => {
  // GIVEN: an app scoping its clients through `user_access`
  await startServerWithSchema({
    name: 'top-role-doors',
    auth: { ...TOP_ROLE_AUTH, scopeTables: ['clients'] },
    tables: [{ name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] }],
  } as never)

  // WHEN: the top role lists the assignments
  await createAuthenticatedEngineer({
    email: `engineer${suffix}@doors.example`,
    password: PASSWORD,
  })
  const engineerList = await request.get('/api/tables/user_access/records')

  // THEN: it reads them, as `admin` does
  expect.soft(engineerList.status(), 'top role lists user_access').toBe(200)

  // AND: an ordinary member does not
  await createAuthenticatedMember({ email: `member${suffix}@doors.example`, password: PASSWORD })
  expect((await request.get('/api/tables/user_access/records')).status()).toBe(404)
}

// ---------------------------------------------------------------------------
// Door 004 — a connection's user roster
// ---------------------------------------------------------------------------

const expectConnectionRoster = async (
  {
    request,
    startServerWithSchema,
    createAuthenticatedEngineer,
    createAuthenticatedMember,
  }: Pick<
    DoorFixtures,
    | 'request'
    | 'startServerWithSchema'
    | 'createAuthenticatedEngineer'
    | 'createAuthenticatedMember'
  >,
  suffix = ''
): Promise<void> => {
  // GIVEN: a per-user OAuth2 connection
  await startServerWithSchema({
    name: 'top-role-doors',
    auth: TOP_ROLE_AUTH,
    connections: [
      {
        name: 'crm',
        type: 'oauth2',
        props: {
          clientId: 'client-id',
          clientSecret: 'client-secret',
          authorizationUrl: 'https://provider.doors.example/authorize',
          tokenUrl: 'https://provider.doors.example/token',
          scopes: ['read'],
          redirectUri: 'https://app.doors.example/api/connections/crm/callback',
          scope: 'user',
        },
      },
    ],
  } as never)

  // WHEN: the top role lists who connected
  await createAuthenticatedEngineer({
    email: `engineer${suffix}@doors.example`,
    password: PASSWORD,
  })
  const engineerRoster = await request.get('/api/connections/crm/users')

  // THEN: it reads the roster, as `admin` does
  expect.soft(engineerRoster.status(), 'top role reads the connection roster').toBe(200)

  // AND: an ordinary member does not
  await createAuthenticatedMember({ email: `member${suffix}@doors.example`, password: PASSWORD })
  expect((await request.get('/api/connections/crm/users')).status()).toBe(404)
}

// ---------------------------------------------------------------------------
// Door 005 — the knowledge rebuild
// ---------------------------------------------------------------------------

const expectRagRebuild = async (
  {
    request,
    startServerWithSchema,
    createAuthenticatedEngineer,
    createAuthenticatedMember,
  }: Pick<
    DoorFixtures,
    | 'request'
    | 'startServerWithSchema'
    | 'createAuthenticatedEngineer'
    | 'createAuthenticatedMember'
  >,
  suffix = ''
): Promise<void> => {
  // GIVEN: an agent with (empty) table knowledge
  await startServerWithSchema({
    name: 'top-role-doors',
    auth: TOP_ROLE_AUTH,
    agents: [{ name: 'helper', role: 'member', systemPrompt: 'Help.', knowledge: { tables: [] } }],
  } as never)

  // WHEN: an ordinary member asks for a rebuild
  await createAuthenticatedMember({ email: `member${suffix}@doors.example`, password: PASSWORD })
  const memberRebuild = await request.post('/api/ai/rag/rebuild', { data: { agent: 'helper' } })

  // THEN: the endpoint does not exist for them
  expect(memberRebuild.status()).toBe(404)

  // AND WHEN: the top role asks
  await createAuthenticatedEngineer({
    email: `engineer${suffix}@doors.example`,
    password: PASSWORD,
  })
  const engineerRebuild = await request.post('/api/ai/rag/rebuild', { data: { agent: 'helper' } })

  // THEN: the rebuild runs, as for `admin`
  expect.soft(engineerRebuild.status(), 'top role rebuilds the knowledge').toBe(200)
}

// ---------------------------------------------------------------------------
// Door 006 — MCP internals, audit list and config tools
// ---------------------------------------------------------------------------

const expectMcpAdminTools = async (
  {
    startServerWithSchema,
    mcpClient,
    createApiKey,
    createAuthenticatedEngineer,
    createAuthenticatedMember,
  }: Pick<
    DoorFixtures,
    | 'startServerWithSchema'
    | 'mcpClient'
    | 'createApiKey'
    | 'createAuthenticatedEngineer'
    | 'createAuthenticatedMember'
  >,
  suffix = ''
): Promise<void> => {
  // GIVEN: an MCP-enabled app whose top role is `engineer`
  await startServerWithSchema(
    { name: 'crm', auth: { ...MCP_AUTH, roles: TOP_ROLE_AUTH.roles } } as never,
    { env: { MCP_ENABLED: 'true' } }
  )
  await createAuthenticatedEngineer({
    email: `engineer${suffix}@doors.example`,
    password: PASSWORD,
  })
  const engineerKey = await createApiKey({ name: `mcp-engineer${suffix}` })
  await createAuthenticatedMember({ email: `member${suffix}@doors.example`, password: PASSWORD })
  const memberKey = await createApiKey({ name: `mcp-member${suffix}` })

  // WHEN: the top role lists the tools
  await mcpClient.connect('http', asApiKey(engineerKey.key))
  const engineerTools = (await mcpClient.listTools()).tools.map((tool) => tool.name)

  // THEN: it is offered the admin-only internals, audit list and config tools
  for (const name of [
    'crm_system_activity_logs_list',
    'crm_system_ai_tool_calls_list',
    'crm_config_read',
  ]) {
    expect.soft(engineerTools, `top role is offered ${name}`).toContain(name)
  }

  // AND: it can call them
  for (const name of ['crm_system_ai_tool_calls_list', 'crm_config_read']) {
    const response = await mcpClient.callToolRaw(name, {})
    const failure =
      'error' in response
        ? response.error
        : response.result.isError === true
          ? response.result.content
          : undefined
    expect.soft(failure, `top role calls ${name}`).toBeUndefined()
  }

  // AND: an ordinary member is offered none of them
  await mcpClient.connect('http', asApiKey(memberKey.key))
  const memberTools = (await mcpClient.listTools()).tools.map((tool) => tool.name)
  expect(memberTools).not.toContain('crm_system_ai_tool_calls_list')
  expect(memberTools).not.toContain('crm_config_read')
}

// ---------------------------------------------------------------------------
// Door 007 — analytics reads
// ---------------------------------------------------------------------------

const expectAnalyticsReads = async (
  {
    request,
    startServerWithSchema,
    createAuthenticatedEngineer,
    createAuthenticatedMember,
  }: Pick<
    DoorFixtures,
    | 'request'
    | 'startServerWithSchema'
    | 'createAuthenticatedEngineer'
    | 'createAuthenticatedMember'
  >,
  suffix = ''
): Promise<void> => {
  // GIVEN: an app with analytics on
  await startServerWithSchema({
    name: 'top-role-doors',
    auth: TOP_ROLE_AUTH,
    analytics: true,
  } as never)

  // WHEN: the top role reads the overview, the event stream and the target split
  await createAuthenticatedEngineer({
    email: `engineer${suffix}@doors.example`,
    password: PASSWORD,
  })
  for (const path of [
    `/api/analytics/overview?${lastWeek()}`,
    `/api/analytics/events?${lastWeek()}`,
    `/api/analytics/targets?${lastWeek()}`,
  ]) {
    // THEN: each answers, as for `admin`
    expect.soft((await request.get(path)).status(), `top role reads ${path}`).toBe(200)
  }

  // AND: an ordinary member is refused
  await createAuthenticatedMember({ email: `member${suffix}@doors.example`, password: PASSWORD })
  expect((await request.get(`/api/analytics/overview?${lastWeek()}`)).status()).toBe(404)
}

// ---------------------------------------------------------------------------
// Door 008 — revealing a form submission's body
// ---------------------------------------------------------------------------

const expectFormReveal = async (
  {
    page,
    startServerWithSchema,
    executeQuery,
    createAuthenticatedEngineer,
  }: Pick<
    DoorFixtures,
    'page' | 'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedEngineer'
  >,
  suffix = ''
): Promise<void> => {
  // GIVEN: a contact form, body reveal allowed by the operator, and one submission
  await startServerWithSchema(
    {
      name: 'top-role-doors',
      auth: TOP_ROLE_AUTH,
      tables: [
        {
          id: 13,
          name: 'leads',
          fields: [
            { id: 1, name: 'email', type: 'email', required: true },
            { id: 2, name: 'message', type: 'long-text' },
          ],
        },
      ],
      forms: [
        {
          id: 1,
          name: 'contact-us',
          title: 'Contact Us',
          path: '/contact',
          submitTo: { table: 'leads' },
          fields: [
            { kind: 'table-field', column: 'email', label: 'Email' },
            { kind: 'table-field', column: 'message', label: 'Message' },
          ],
        },
      ],
    } as never,
    { env: { ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'true' } }
  )
  const email = `lead${suffix}@doors.example`
  const submitted = await page.request.post('/api/forms/contact-us/submissions', {
    data: { email, message: 'Please call me back' },
  })
  expect(submitted.status()).toBe(201)
  const rows = (
    await executeQuery(
      `SELECT id FROM system.form_submissions WHERE form_name = 'contact-us' AND data->>'email' = $1`,
      [email]
    )
  ).rows as ReadonlyArray<{ readonly id: string }>
  const id = rows[0]!.id

  // WHEN: the top role asks for the submission with its body revealed
  await createAuthenticatedEngineer({
    email: `engineer${suffix}@doors.example`,
    password: PASSWORD,
  })
  const revealed = await page.request.get(
    `/api/admin/forms/contact-us/submissions/${encodeURIComponent(id)}?reveal=true`
  )

  // THEN: the body is revealed, as for `admin`
  expect.soft(revealed.status(), 'top role reveals the submission body').toBe(200)
}

// ---------------------------------------------------------------------------
// Door 009 — an admin-only default (signing a URL on a bucket with no `sign` grant)
// ---------------------------------------------------------------------------

const expectAdminOnlyDefault = async (
  {
    request,
    startServerWithSchema,
    storage,
    createAuthenticatedEngineer,
    createAuthenticatedMember,
  }: Pick<
    DoorFixtures,
    | 'request'
    | 'startServerWithSchema'
    | 'storage'
    | 'createAuthenticatedEngineer'
    | 'createAuthenticatedMember'
  >,
  suffix = ''
): Promise<void> => {
  // GIVEN: a bucket declaring no permissions, holding a real file
  await startServerWithSchema({
    name: 'top-role-doors',
    auth: TOP_ROLE_AUTH,
    buckets: [{ name: 'vault' }],
  } as never)
  const file = `contract${suffix}.txt`
  await storage.uploadFile(file, Buffer.from('signed contract'), 'text/plain', 'vault')

  // WHEN: an ordinary member asks for a signed URL
  await createAuthenticatedMember({ email: `member${suffix}@doors.example`, password: PASSWORD })
  const memberSign = await request.post('/api/buckets/vault/sign', { data: { path: file } })

  // THEN: the admin-only default refuses them
  expect(memberSign.status()).toBe(404)

  // AND WHEN: the top role asks
  await createAuthenticatedEngineer({
    email: `engineer${suffix}@doors.example`,
    password: PASSWORD,
  })
  const engineerSign = await request.post('/api/buckets/vault/sign', { data: { path: file } })

  // THEN: the admin-only default admits it, as it admits `admin`
  expect.soft(engineerSign.status(), 'top role signs under the admin-only default').toBe(200)
}

// ---------------------------------------------------------------------------
// Door 010 — running a manual or a cron automation on demand
// ---------------------------------------------------------------------------

/** A record-create action logging `entry`, for the automation door. */
const logAction = (entry: string) => ({
  name: 'log',
  type: 'record',
  operator: 'create',
  props: { table: 'job_log', data: { entry } },
})

const expectAutomationTriggers = async (
  {
    request,
    startServerWithSchema,
    createAuthenticatedEngineer,
    createAuthenticatedMember,
  }: Pick<
    DoorFixtures,
    | 'request'
    | 'startServerWithSchema'
    | 'createAuthenticatedEngineer'
    | 'createAuthenticatedMember'
  >,
  suffix = ''
): Promise<void> => {
  // GIVEN: a manual automation that names no role (so `admin` is required) and a cron automation
  await startServerWithSchema({
    name: 'top-role-doors',
    auth: TOP_ROLE_AUTH,
    tables: [
      { id: 14, name: 'job_log', fields: [{ id: 1, name: 'entry', type: 'single-line-text' }] },
    ],
    automations: [
      {
        name: 'clear-cache',
        trigger: { type: 'manual', label: 'Clear cache' },
        actions: [logAction('cache cleared')],
      },
      {
        name: 'nightly-digest',
        trigger: { type: 'cron', expression: '0 3 * * *' },
        actions: [logAction('digest sent')],
      },
    ],
  } as never)

  // WHEN: an ordinary member runs them
  await createAuthenticatedMember({ email: `member${suffix}@doors.example`, password: PASSWORD })
  // THEN: both refuse them
  for (const name of ['clear-cache', 'nightly-digest']) {
    expect((await request.post(`/api/automations/${name}/trigger`, { data: {} })).status()).toBe(
      404
    )
  }

  // AND WHEN: the top role runs them
  await createAuthenticatedEngineer({
    email: `engineer${suffix}@doors.example`,
    password: PASSWORD,
  })
  for (const name of ['clear-cache', 'nightly-digest']) {
    const response = await request.post(`/api/automations/${name}/trigger`, { data: {} })
    // THEN: both run, as for `admin`
    expect.soft(response.ok(), `top role runs ${name} (status ${response.status()})`).toBe(true)
  }
}

test.describe('US-TABLES-PERMISSIONS-TOP-ROLE-ADMIN-DOORS: The app top role opens every admin door', () => {
  test(
    'APP-TABLES-TOP-ROLE-DOORS-001: the table-permission admin override admits the top role and still refuses a member',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedEngineer,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a table whose grants name `staff` only
      // WHEN: the top role and then a member list and create
      // THEN: the top role passes the admin override; the member is refused
      await expectTableGrantOverride({
        request,
        startServerWithSchema,
        createAuthenticatedEngineer,
        createAuthenticatedMember,
      })
    }
  )

  test(
    'APP-TABLES-TOP-ROLE-DOORS-002: the top role reads and moderates pending comments; a member cannot moderate',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedEngineer,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: a moderated table with a pending guest comment
      // WHEN: the top role reads the thread and a member, then the top role, moderates it
      // THEN: the top role sees and moderates it; the member is refused
      await expectCommentModeration({
        request,
        startServerWithSchema,
        createAuthenticatedUser,
        createAuthenticatedEngineer,
        createAuthenticatedMember,
        signOut,
      })
    }
  )

  test(
    'APP-TABLES-TOP-ROLE-DOORS-003: the top role lists user_access assignments; a member is refused',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedEngineer,
      createAuthenticatedMember,
    }) => {
      // GIVEN: an app scoping clients through user_access
      // WHEN: the top role and then a member list the assignments
      // THEN: the top role reads them; the member is refused
      await expectUserAccessRoutes({
        request,
        startServerWithSchema,
        createAuthenticatedEngineer,
        createAuthenticatedMember,
      })
    }
  )

  test(
    "APP-TABLES-TOP-ROLE-DOORS-004: the top role reads a connection's user roster; a member is refused",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedEngineer,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a per-user OAuth2 connection
      // WHEN: the top role and then a member read its roster
      // THEN: the top role reads it; the member is refused
      await expectConnectionRoster({
        request,
        startServerWithSchema,
        createAuthenticatedEngineer,
        createAuthenticatedMember,
      })
    }
  )

  test(
    'APP-TABLES-TOP-ROLE-DOORS-005: the top role rebuilds agent knowledge; a member is refused',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedEngineer,
      createAuthenticatedMember,
    }) => {
      // GIVEN: an agent with table knowledge
      // WHEN: a member and then the top role ask for a rebuild
      // THEN: the member is refused; the top role rebuilds
      await expectRagRebuild({
        request,
        startServerWithSchema,
        createAuthenticatedEngineer,
        createAuthenticatedMember,
      })
    }
  )

  test(
    'APP-TABLES-TOP-ROLE-DOORS-006: over MCP the top role is offered and may call the internals, audit and config tools; a member is not offered them',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      mcpClient,
      createApiKey,
      createAuthenticatedEngineer,
      createAuthenticatedMember,
    }) => {
      // GIVEN: an MCP-enabled app and an API key per role
      // WHEN: each key lists and calls the admin-only tools
      // THEN: the top role is offered and may call them; the member is not offered them
      await expectMcpAdminTools({
        startServerWithSchema,
        mcpClient,
        createApiKey,
        createAuthenticatedEngineer,
        createAuthenticatedMember,
      })
    }
  )

  test(
    'APP-TABLES-TOP-ROLE-DOORS-007: the top role reads the analytics overview, events and targets; a member is refused',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedEngineer,
      createAuthenticatedMember,
    }) => {
      // GIVEN: an app with analytics on
      // WHEN: the top role and then a member read the analytics endpoints
      // THEN: the top role reads them; the member is refused
      await expectAnalyticsReads({
        request,
        startServerWithSchema,
        createAuthenticatedEngineer,
        createAuthenticatedMember,
      })
    }
  )

  test(
    "APP-TABLES-TOP-ROLE-DOORS-008: the top role may reveal a form submission's body when the operator allows it",
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedEngineer }) => {
      // GIVEN: a submitted contact form with body reveal allowed
      // WHEN: the top role asks for the body
      // THEN: the body is revealed
      await expectFormReveal({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedEngineer,
      })
    }
  )

  test(
    'APP-TABLES-TOP-ROLE-DOORS-009: an admin-only default admits the top role and refuses a member',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      storage,
      createAuthenticatedEngineer,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a bucket declaring no permissions
      // WHEN: a member and then the top role ask for a signed URL
      // THEN: the member is refused; the top role signs
      await expectAdminOnlyDefault({
        request,
        startServerWithSchema,
        storage,
        createAuthenticatedEngineer,
        createAuthenticatedMember,
      })
    }
  )

  test(
    'APP-TABLES-TOP-ROLE-DOORS-010: the top role runs a role-less manual automation and a cron automation on demand; a member is refused',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedEngineer,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a role-less manual automation and a cron automation
      // WHEN: a member and then the top role run them
      // THEN: the member is refused; the top role runs both
      await expectAutomationTriggers({
        request,
        startServerWithSchema,
        createAuthenticatedEngineer,
        createAuthenticatedMember,
      })
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ==========================================================================
  // Each step reboots the server against the SAME per-test database, so every
  // step signs its users up under its own email suffix, and empties the
  // previous step's tables first (a boot refuses to drop a populated table).
  test(
    'APP-TABLES-TOP-ROLE-DOORS-REGRESSION: the app top role opens every admin door a member is refused',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      storage,
      mcpClient,
      createApiKey,
      createAuthenticatedUser,
      createAuthenticatedEngineer,
      createAuthenticatedMember,
      signOut,
    }) => {
      const fixtures = {
        page,
        request,
        startServerWithSchema,
        executeQuery,
        storage,
        mcpClient,
        createApiKey,
        createAuthenticatedUser,
        createAuthenticatedEngineer,
        createAuthenticatedMember,
        signOut,
      }

      await test.step('APP-TABLES-TOP-ROLE-DOORS-001: table-permission admin override', async () => {
        await expectTableGrantOverride(fixtures, '-r1')
      })

      await test.step('APP-TABLES-TOP-ROLE-DOORS-002: comment moderation', async () => {
        await emptyAppTables(executeQuery)
        await expectCommentModeration(fixtures, '-r2')
      })

      await test.step('APP-TABLES-TOP-ROLE-DOORS-003: user_access routes', async () => {
        await emptyAppTables(executeQuery)
        await expectUserAccessRoutes(fixtures, '-r3')
      })

      await test.step('APP-TABLES-TOP-ROLE-DOORS-004: connection roster', async () => {
        await emptyAppTables(executeQuery)
        await expectConnectionRoster(fixtures, '-r4')
      })

      await test.step('APP-TABLES-TOP-ROLE-DOORS-005: knowledge rebuild', async () => {
        await emptyAppTables(executeQuery)
        await expectRagRebuild(fixtures, '-r5')
      })

      await test.step('APP-TABLES-TOP-ROLE-DOORS-006: MCP admin tools', async () => {
        await emptyAppTables(executeQuery)
        await expectMcpAdminTools(fixtures, '-r6')
      })

      await test.step('APP-TABLES-TOP-ROLE-DOORS-007: analytics reads', async () => {
        await emptyAppTables(executeQuery)
        await expectAnalyticsReads(fixtures, '-r7')
      })

      await test.step('APP-TABLES-TOP-ROLE-DOORS-008: form body reveal', async () => {
        await emptyAppTables(executeQuery)
        await expectFormReveal(fixtures, '-r8')
      })

      await test.step('APP-TABLES-TOP-ROLE-DOORS-009: admin-only default', async () => {
        await emptyAppTables(executeQuery)
        await expectAdminOnlyDefault(fixtures, '-r9')
      })

      await test.step('APP-TABLES-TOP-ROLE-DOORS-010: automation triggers', async () => {
        await emptyAppTables(executeQuery)
        await expectAutomationTriggers(fixtures, '-r10')
      })
    }
  )
})
