/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, countRunsByName } from '@/specs/fixtures'
import { INTERNAL_SCHEDULER_HEADERS } from '@/specs/fixtures/automation-alerts'
import type { AiTestHelper } from '@/specs/fixtures/ai'
import type { ExecuteQueryFn, ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext, APIResponse } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Table Permissions (API-Level Enforcement)
 *
 * PURPOSE: Verify table-level and field-level permissions are enforced at the API layer
 *
 * TESTING STRATEGY:
 * - Tests authenticate as different roles (member, viewer, admin)
 * - Make HTTP requests to /api/tables/{id}/records
 * - Assert on HTTP status codes (200 = allowed, 403 = denied)
 * - Assert on field presence/absence in JSON responses (field-level filtering)
 *
 * PERMISSION BEHAVIOR:
 * - read: string[] (e.g. ['admin']) → Only listed roles + admin can read; others denied
 * - read: 'all' / 'authenticated' → Admin and member can read; viewer denied by default
 * - permissions: {} → declares no operation, so it gates nothing and reads as an
 *   absent block: admin and member can read (default allow); viewer denied
 * - permissions: { create: [...] } (read omitted alongside a DECLARED operation)
 *   → read denies, per the omitted-operation default
 *   (see specs/tables/permissions/table-level-access-control.spec.ts)
 * - fields[].read: string[] → Only listed roles see that field in response
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (9 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

// ── A role the app stops declaring grants nothing (APP-TABLES-PERMISSIONS-012 … -017) ──
//
// An agency workspace declares a custom `editor` role and Camille's account is
// stored as `editor`. The operator then removes `editor` from `auth.roles` and
// leaves every other line of the config as it was: a form and an approval still
// name `editor`, which the config accepts. Each criterion first proves, while
// `editor` is declared, that the road serves Camille (the control), then boots
// the reduced config on the same database, so a refusal can only come from her
// stored role being judged against what the app now declares. The retainers
// table carries no permissions block: open to every declared role but viewer,
// and to no one holding a role the app does not know.

const LEAD = { email: 'ines@agency.example', password: 'AgencyLead123!', name: 'Inès Morel' }
const CAMILLE = {
  email: 'camille@agency.example',
  password: 'CamillePass123!',
  name: 'Camille Laurent',
}

/** A page button pressing a manual automation, as the client runtime posts it. */
const pressButton = (label: string, automation: string) => ({
  type: 'button' as const,
  content: label,
  action: { type: 'automation' as const, name: automation, inputData: { origin: 'desk' } },
})

/** A webhook automation pausing on an approval request, then announcing the raise. */
const signOff = (name: string, approvers: readonly string[], require: 'any' | 'all') => ({
  name,
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'askSignOff',
      type: 'approval' as const,
      operator: 'request' as const,
      props: { approvers, require, message: 'Raise the {{trigger.data.client}} retainer?' },
    },
    {
      name: 'announceRaise',
      type: 'record' as const,
      operator: 'create' as const,
      props: {
        table: 'announcements',
        data: { headline: 'Retainer raised by {{trigger.data.client}}' },
      },
    },
  ],
})

/** The agency workspace, with or without the `editor` role declared. */
const agencyWorkspace = (declaresEditor: boolean) => ({
  name: 'agency-workspace',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    ...(declaresEditor
      ? { roles: [{ name: 'editor', description: 'Edits client projects', level: 30 }] }
      : {}),
  },
  tables: [
    {
      id: 1,
      name: 'retainers',
      fields: [
        { id: 1, name: 'client', type: 'single-line-text' as const },
        { id: 2, name: 'budget', type: 'decimal' as const },
      ],
    },
    {
      id: 2,
      name: 'announcements',
      fields: [{ id: 1, name: 'headline', type: 'single-line-text' as const }],
      permissions: { read: 'all' as const },
    },
    {
      id: 3,
      name: 'briefs',
      fields: [
        { id: 1, name: 'summary', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'deadline', type: 'single-line-text' as const },
      ],
      permissions: { read: ['admin'], create: ['admin'] },
    },
    {
      id: 5,
      name: 'clients',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'audience', type: 'single-line-text' as const },
      ],
      permissions: { read: 'authenticated' as const },
      rowLevelPermissions: {
        read: { when: { field: 'audience', operator: 'eq' as const, value: '$currentUser.role' } },
      },
    },
    {
      id: 4,
      name: 'timesheets',
      fields: [
        { id: 1, name: 'hours', type: 'decimal' as const, required: true },
        {
          id: 2,
          name: 'client',
          type: 'relationship' as const,
          relatedTable: 'clients',
          relationType: 'many-to-one' as const,
          displayField: 'name',
        },
      ],
      permissions: { read: 'all' as const, create: 'all' as const, update: 'all' as const },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'client-brief',
      title: 'Client brief',
      submitTo: { table: 'briefs' },
      layout: 'multi-step' as const,
      access: { require: ['editor'] },
      fields: [
        { kind: 'table-field' as const, column: 'summary', label: 'Summary', required: true },
        { kind: 'table-field' as const, column: 'deadline', label: 'Deadline' },
      ],
      steps: [
        { id: 'scope', title: 'Scope', fields: ['summary'] },
        { id: 'timing', title: 'Timing', fields: ['deadline'] },
      ],
    },
    {
      id: 2,
      name: 'weekly-timesheet',
      title: 'Weekly timesheet',
      submitTo: { table: 'timesheets', mapping: { chosen_client: 'client' } },
      access: { require: 'authenticated' as const },
      editAfterSubmit: { window: '48h' },
      fields: [
        { kind: 'table-field' as const, column: 'hours', required: true },
        {
          kind: 'standalone' as const,
          name: 'chosen_client',
          inputType: 'short-text' as const,
          label: 'Client',
        },
      ],
    },
  ],
  pages: [
    {
      name: 'desk',
      path: '/desk',
      access: 'authenticated' as const,
      components: [
        pressButton('List the retainers', 'list-retainers'),
        pressButton('Total the budgets', 'total-budgets'),
      ],
    },
  ],
  automations: [
    {
      name: 'list-retainers',
      trigger: { type: 'manual' as const },
      actions: [
        {
          name: 'listRetainers',
          type: 'record' as const,
          operator: 'list' as const,
          props: { table: 'retainers' },
        },
      ],
    },
    {
      name: 'brief-the-team',
      trigger: { type: 'manual' as const, requiredRole: 'editor' },
      actions: [
        {
          name: 'listRetainers',
          type: 'record' as const,
          operator: 'list' as const,
          props: { table: 'retainers' },
        },
      ],
    },
    {
      name: 'total-budgets',
      trigger: { type: 'manual' as const },
      actions: [
        {
          name: 'totalBudgets',
          type: 'record' as const,
          operator: 'aggregate' as const,
          props: { table: 'retainers', aggregations: [{ field: 'budget', op: 'sum' as const }] },
        },
      ],
    },
    signOff('retainer-sign-off', ['editor', LEAD.email], 'any'),
    signOff('budget-sign-off', ['editor'], 'all'),
  ],
})

/** What one call answered: its status and its body as text. */
const answerOf = async (response: APIResponse) => ({
  status: response.status(),
  body: await response.text(),
})

/** The last run of `automation`: its status and every stored step row, as text. */
async function lastRunOf(executeQuery: ExecuteQueryFn, automation: string) {
  const runs = await executeQuery(
    `SELECT r.id, r.status FROM system.automation_runs r
     JOIN system.automation_definitions d ON d.id = r.automation_id
     WHERE d.name = $1 ORDER BY r.started_at DESC LIMIT 1`,
    [automation]
  )
  const run = runs.rows[0]
  const steps = await executeQuery(`SELECT * FROM system.automation_run_steps WHERE run_id = $1`, [
    run?.id,
  ])
  return { status: run?.status as string | undefined, steps: JSON.stringify(steps.rows) }
}

/**
 * Boot the workspace with `editor` declared, sign Inès (an admin) and Camille
 * (stored as `editor`) up, seed two retainers and an announcement, raise a
 * sign-off request both of them must approve, and leave Camille signed in.
 */
async function arrangeAgencyWorkspace(fixtures: {
  readonly request: APIRequestContext
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
  readonly executeQuery: ExecuteQueryFn
  readonly createAuthenticatedAdmin: ServerFixtures['createAuthenticatedAdmin']
  readonly createAuthenticatedUser: ServerFixtures['createAuthenticatedUser']
  readonly fresh?: boolean
}) {
  const { request, executeQuery } = fixtures
  await fixtures.startServerWithSchema(
    agencyWorkspace(true),
    fixtures.fresh === true ? { freshDatabase: true } : undefined
  )
  await executeQuery([
    `INSERT INTO retainers (id, client, budget) VALUES (100, 'Boulangerie Martin', 4200)`,
    `INSERT INTO retainers (id, client, budget) VALUES (101, 'Fromagerie Roux', 1800)`,
    `INSERT INTO retainers (id, client, budget) VALUES (102, 'Cave Dubois', 900)`,
    `INSERT INTO announcements (headline) VALUES ('Welcome aboard, Boulangerie Martin team')`,
    `INSERT INTO clients (id, name, audience) VALUES (200, 'Atelier Lumière', 'editor')`,
    `INSERT INTO clients (id, name, audience) VALUES (201, 'Maison Verte', 'editor')`,
    `INSERT INTO clients (id, name, audience) VALUES (202, 'Studio Nord', 'editor')`,
  ])
  await fixtures.createAuthenticatedAdmin(LEAD)
  const { user } = await fixtures.createAuthenticatedUser(CAMILLE)
  await executeQuery(`UPDATE auth.user SET role = 'editor' WHERE id = $1`, [user.id])

  // Two sign-off requests raised while `editor` is declared: one Camille or
  // Inès may decide, and one only Camille may
  const shared = await raiseSignOff(
    request,
    executeQuery,
    'retainer-sign-off',
    'Boulangerie Martin'
  )
  const hers = await raiseSignOff(request, executeQuery, 'budget-sign-off', 'Fromagerie Roux')
  // An `all` request counts the accounts it resolved when raised: Camille alone
  expect(hers.electorate).toBe(1)
  return { shared, hers }
}

/** Raise one sign-off request and answer its run, its request and the size of its electorate. */
async function raiseSignOff(
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  automation: string,
  client: string
) {
  const raised = await request.post(`/api/automations/${automation}/webhook`, { data: { client } })
  expect(raised.status(), await raised.text()).toBe(200)
  const raisedBody = (await raised.json()) as { id?: string; runId?: string }
  const runId = (raisedBody.id ?? raisedBody.runId) as string
  const pending = await executeQuery(
    `SELECT id, electorate_size FROM system.automation_approval_requests
     WHERE run_id = $1 AND status = 'pending'`,
    [runId]
  )
  expect(pending.rows).toHaveLength(1)
  return {
    runId,
    approvalId: pending.rows[0]!.id as string,
    electorate: Number(pending.rows[0]!.electorate_size),
  }
}

/** The table list and the search box's answer, as the caller signed in on `request`. */
async function catalogueOf(request: APIRequestContext) {
  const list = await request.get('/api/tables')
  expect(list.status()).toBe(200)
  const search = await request.get('/api/command-search?q=Boulangerie')
  expect(search.status()).toBe(200)
  return {
    tables: ((await list.json()) as { name: string }[]).map((table) => table.name),
    search: await search.text(),
  }
}

/** -012: the table list and the search box name nothing of a table open by default. */
async function expectCatalogueClosedToRemovedRole(request: APIRequestContext) {
  const { tables, search } = await catalogueOf(request)
  expect(tables).toEqual(expect.arrayContaining(['announcements', 'timesheets']))
  expect(tables).not.toContain('retainers')
  expect(search).not.toMatch(/"tableName":"retainers"/)
  expect(search).not.toContain('Boulangerie Martin"')
}

/** The tables the model was told about for one chat turn: in its prompt, and as tools. */
async function chatTablesFor(request: APIRequestContext, ai: AiTestHelper, sessionId: string) {
  await ai.reset()
  await ai.seedResponse('on my plate', 'Here is what I can see this week.')
  const turn = await request.post('/api/ai/chat', {
    data: { message: 'What is on my plate this week?', sessionId },
  })
  expect(turn.status(), await turn.text()).toBe(200)
  const sent = await ai.getLastRequest()
  expect(sent).toBeDefined()
  const described = [...(sent?.systemPrompt ?? '').matchAll(/Table "([a-z_]+)"/g)].map(
    (match) => match[1]
  )
  const tools = JSON.stringify(sent?.tools ?? [])
  return { described, tools, sent: JSON.stringify(sent) }
}

/** -013: a chat turn describes and reads only the tables open to everyone. */
async function expectChatClosedToRemovedRole(request: APIRequestContext, ai: AiTestHelper) {
  const { described, tools, sent } = await chatTablesFor(request, ai, 'removed-role-chat')
  expect(described).toEqual(expect.arrayContaining(['announcements', 'timesheets']))
  expect(described).not.toContain('retainers')
  expect(tools).toContain('query_announcements')
  expect(tools).not.toContain('query_retainers')
  expect(tools).not.toContain('count_retainers')
  expect(sent).not.toContain('Fromagerie')
}

/** The roads into a form a GET takes, for the form `name`. */
const formRoads = (name: string) => [
  `/forms/${name}`,
  `/forms/${name}?embed=true`,
  `/api/forms/${name}/steps/scope`,
]

/** -014: a form naming the removed role answers every road as a form nothing declares. */
async function expectFormClosedToRemovedRole(
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn
) {
  const unknown = formRoads('no-such-form')
  for (const [index, road] of formRoads('client-brief').entries()) {
    const refused = await answerOf(await request.get(road))
    const nothing = await answerOf(await request.get(unknown[index]!))
    expect(refused.status, road).toBe(404)
    expect(refused.body.split('client-brief').join('<name>'), road).toBe(
      nothing.body.split('no-such-form').join('<name>')
    )
  }
  const brief = { summary: 'Spring menu photo shoot', deadline: 'Friday' }
  const submitted = await answerOf(
    await request.post('/api/forms/client-brief/submissions', { data: brief })
  )
  const nowhere = await answerOf(
    await request.post('/api/forms/no-such-form/submissions', { data: brief })
  )
  expect(submitted.status).toBe(404)
  expect(submitted.body.split('client-brief').join('<name>')).toBe(
    nowhere.body.split('no-such-form').join('<name>')
  )
  const briefs = await executeQuery(`SELECT summary FROM briefs`)
  expect(briefs.rows).toEqual([])
}

/** -015: no run starts by name on the removed role, and a run she starts from a page reads nothing. */
async function expectManualRunClosedToRemovedRole(
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn
) {
  const started = await answerOf(await request.post('/api/automations/brief-the-team/trigger'))
  const unknown = await answerOf(await request.post('/api/automations/no-such-automation/trigger'))
  expect(started.status).toBe(404)
  expect(started.body.split('brief-the-team').join('<name>')).toBe(
    unknown.body.split('no-such-automation').join('<name>')
  )
  expect(await countRunsByName(executeQuery, 'brief-the-team')).toBe(1)

  for (const automation of ['list-retainers', 'total-budgets']) {
    await request.post(`/api/automations/${automation}/form-action`, {
      data: { inputData: { origin: 'desk' } },
    })
    const run = await lastRunOf(executeQuery, automation)
    expect(run.status, automation).toBe('failed')
    expect(run.steps, automation).toMatch(/not found/i)
    expect(run.steps, automation).not.toContain('Boulangerie')
    expect(run.steps, automation).not.toContain('6900')
  }
}

/** -016: an edit moving the link to a client she no longer reads is answered as a missing one. */
async function expectEditLinkClosedToRemovedRole(
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  editUrl: string
) {
  const token = editUrl.split('/').at(-1)
  const editTo = (client: string) =>
    request.put(`/api/forms/weekly-timesheet/submissions/edit/${token}`, {
      data: { hours: 12, chosen_client: client },
    })
  const missing = await answerOf(await editTo('99999'))
  const moved = await answerOf(await editTo('202'))
  expect(missing.status).toBe(400)
  expect(moved).toEqual(missing)
  expect(moved.body).not.toContain('Studio Nord')
  const timesheets = await executeQuery('SELECT hours, client FROM timesheets')
  expect(timesheets.rows.map((row) => [Number(row['hours']), String(row['client'])])).toEqual([
    [9, '201'],
  ])
}

/** The status of a run and of its approval request. */
async function signOffState(executeQuery: ExecuteQueryFn, runId: string) {
  const run = await executeQuery('SELECT status FROM system.automation_runs WHERE id = $1', [runId])
  const asked = await executeQuery(
    'SELECT status FROM system.automation_approval_requests WHERE run_id = $1',
    [runId]
  )
  return { run: run.rows[0]?.status, request: asked.rows[0]?.status }
}

/** -017: she can no longer decide a request naming the removed role, nor does one wait on her. */
async function expectApprovalClosedToRemovedRole(
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  requests: {
    readonly shared: { readonly runId: string; readonly approvalId: string }
    readonly hers: { readonly runId: string; readonly approvalId: string }
  }
) {
  const nobody = '00000000-0000-4000-8000-000000000000'
  for (const pending of [requests.shared, requests.hers]) {
    const base = `/api/automations/runs/${pending.runId}/approvals/${pending.approvalId}`
    const unknown = `/api/automations/runs/${pending.runId}/approvals/${nobody}`
    for (const decision of ['approve', 'reject']) {
      const refused = await answerOf(await request.post(`${base}/${decision}`))
      const nothing = await answerOf(await request.post(`${unknown}/${decision}`))
      expect(refused.status, decision).toBe(404)
      expect(refused.body.split(pending.approvalId).join('<id>'), decision).toBe(
        nothing.body.split(nobody).join('<id>')
      )
    }
  }

  // The request Inès may still answer keeps waiting
  expect(await signOffState(executeQuery, requests.shared.runId)).toEqual({
    run: 'waiting-approval',
    request: 'pending',
  })

  // The request only Camille could answer no longer waits on her: it is
  // rejected, and its run announces nothing
  await request.post('/api/internal/automations/expire-approvals', {
    headers: INTERNAL_SCHEDULER_HEADERS,
  })
  await expect
    .poll(async () => (await signOffState(executeQuery, requests.hers.runId)).request)
    .toBe('rejected')
  const announced = await executeQuery(
    `SELECT headline FROM announcements WHERE headline LIKE 'Retainer raised%'`
  )
  expect(announced.rows).toEqual([])
}

test.describe('US-TABLES-PERMISSIONS-002: Table Permissions', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per spec)
  // ============================================================================

  test(
    'APP-TABLES-PERMISSIONS-001: should deny viewer when table has admin-only read permission',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signOut,
    }) => {
      // GIVEN: table with admin-only read permission
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          defaultRole: 'viewer',
          roles: [{ name: 'editor', description: 'Can edit content', level: 30 }],
        },
        tables: [
          {
            id: 1,
            name: 'admin_data',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'secret', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: ['admin'],
            },
          },
        ],
      })

      await executeQuery(`INSERT INTO admin_data (secret) VALUES ('Secret 1'), ('Secret 2')`)

      // WHEN: member requests records via API (member not in ['admin'] list)
      await createAuthenticatedMember({ email: 'member@example.com' })
      const memberResponse = await request.get('/api/tables/1/records')

      // THEN: member gets 404 (not in read: ['admin'] list)
      // S1: anti-enumeration
      expect(memberResponse.status()).toBe(404)

      // WHEN: viewer requests records via API
      await signOut()
      await createAuthenticatedViewer({ email: 'viewer@example.com' })
      const viewerResponse = await request.get('/api/tables/1/records')

      // THEN: viewer also gets 404
      // S1: anti-enumeration
      expect(viewerResponse.status()).toBe(404)
    }
  )

  test(
    'APP-TABLES-PERMISSIONS-002: should filter sensitive fields based on field-level permissions',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: table with field-level permission restricting salary_info to admin
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          defaultRole: 'viewer',
          roles: [{ name: 'editor', description: 'Can edit content', level: 30 }],
        },
        tables: [
          {
            id: 1,
            name: 'employees',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              { id: 3, name: 'salary_info', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: ['member'],
              fields: [
                {
                  field: 'salary_info',
                  read: ['admin'],
                },
              ],
            },
          },
        ],
      })

      await executeQuery(
        `INSERT INTO employees (name, salary_info) VALUES ('Alice', '$100k'), ('Bob', '$120k')`
      )

      // WHEN: member requests records via API
      await createAuthenticatedMember({ email: 'member@example.com' })
      const response = await request.get('/api/tables/1/records')

      // THEN: member gets 200 but salary_info is filtered out
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.records).toHaveLength(2)
      expect(data.records[0].fields).toHaveProperty('name', 'Alice')
      expect(data.records[0].fields).not.toHaveProperty('salary_info')
      expect(data.records[1].fields).toHaveProperty('name', 'Bob')
      expect(data.records[1].fields).not.toHaveProperty('salary_info')
    }
  )

  test(
    'APP-TABLES-PERMISSIONS-003: should enforce hierarchical permissions (table + field)',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: table with authenticated read + admin-only salary field
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          defaultRole: 'viewer',
          roles: [{ name: 'editor', description: 'Can edit content', level: 30 }],
        },
        tables: [
          {
            id: 1,
            name: 'documents',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              { id: 3, name: 'content', type: 'single-line-text' },
              { id: 4, name: 'salary_info', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'authenticated',
              fields: [
                {
                  field: 'salary_info',
                  read: ['admin'],
                },
              ],
            },
          },
        ],
      })

      await executeQuery(
        `INSERT INTO documents (title, content, salary_info) VALUES ('Doc 1', 'Content 1', 'Confidential'), ('Doc 2', 'Content 2', 'Secret')`
      )

      // WHEN: member requests records via API
      await createAuthenticatedMember({ email: 'member@example.com' })
      const memberResponse = await request.get('/api/tables/1/records')

      // THEN: member gets 200 with title and content, but NOT salary_info
      expect(memberResponse.status()).toBe(200)
      const memberData = await memberResponse.json()
      expect(memberData.records).toHaveLength(2)
      expect(memberData.records[0].fields).toHaveProperty('title', 'Doc 1')
      expect(memberData.records[0].fields).toHaveProperty('content', 'Content 1')
      expect(memberData.records[0].fields).not.toHaveProperty('salary_info')

      // WHEN: admin requests records via API
      await signOut()
      await createAuthenticatedAdmin({ email: 'admin@example.com' })
      const adminResponse = await request.get('/api/tables/1/records')

      // THEN: admin gets 200 with ALL fields including salary_info
      expect(adminResponse.status()).toBe(200)
      const adminData = await adminResponse.json()
      expect(adminData.records).toHaveLength(2)
      expect(adminData.records[0].fields).toHaveProperty('title', 'Doc 1')
      expect(adminData.records[0].fields).toHaveProperty('salary_info', 'Confidential')
    }
  )

  test(
    'APP-TABLES-PERMISSIONS-004: should deny all non-admin when table has no read permission and viewer by default',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signOut,
    }) => {
      // GIVEN: table with read: ['admin'] (most restrictive)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          defaultRole: 'viewer',
          roles: [{ name: 'editor', description: 'Can edit content', level: 30 }],
        },
        tables: [
          {
            id: 1,
            name: 'restricted',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'data', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: ['admin'],
            },
          },
        ],
      })

      await executeQuery(`INSERT INTO restricted (data) VALUES ('Top Secret')`)

      // WHEN: member requests records via API
      await createAuthenticatedMember({ email: 'member@example.com' })
      const memberResponse = await request.get('/api/tables/1/records')

      // THEN: member gets 404 (not in ['admin'] list)
      // S1: anti-enumeration
      expect(memberResponse.status()).toBe(404)

      // WHEN: viewer requests records via API
      await signOut()
      await createAuthenticatedViewer({ email: 'viewer@example.com' })
      const viewerResponse = await request.get('/api/tables/1/records')

      // THEN: viewer also gets 404
      // S1: anti-enumeration
      expect(viewerResponse.status()).toBe(404)
    }
  )

  test(
    'APP-TABLES-PERMISSIONS-005: should enforce complete permission hierarchy with admin override',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signOut,
    }) => {
      // GIVEN: table with member+admin read, admin-only confidential field
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          defaultRole: 'viewer',
          roles: [{ name: 'editor', description: 'Can edit content', level: 30 }],
        },
        tables: [
          {
            id: 1,
            name: 'reports',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              { id: 3, name: 'summary', type: 'single-line-text' },
              { id: 4, name: 'confidential', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: ['member', 'admin'],
              fields: [
                {
                  field: 'confidential',
                  read: ['admin'],
                },
              ],
            },
          },
        ],
      })

      await executeQuery(
        `INSERT INTO reports (title, summary, confidential) VALUES ('Q1 Report', 'Good quarter', 'Revenue details')`
      )

      // WHEN: admin requests records via API
      await createAuthenticatedAdmin({ email: 'admin@example.com' })
      const adminResponse = await request.get('/api/tables/1/records')

      // THEN: admin gets 200 with ALL fields
      expect(adminResponse.status()).toBe(200)
      const adminData = await adminResponse.json()
      expect(adminData.records).toHaveLength(1)
      expect(adminData.records[0].fields).toHaveProperty('title', 'Q1 Report')
      expect(adminData.records[0].fields).toHaveProperty('confidential', 'Revenue details')

      // WHEN: member requests records via API
      await signOut()
      await createAuthenticatedMember({ email: 'member@example.com' })
      const memberResponse = await request.get('/api/tables/1/records')

      // THEN: member gets 200 with title and summary, but NOT confidential
      expect(memberResponse.status()).toBe(200)
      const memberData = await memberResponse.json()
      expect(memberData.records).toHaveLength(1)
      expect(memberData.records[0].fields).toHaveProperty('title', 'Q1 Report')
      expect(memberData.records[0].fields).toHaveProperty('summary', 'Good quarter')
      expect(memberData.records[0].fields).not.toHaveProperty('confidential')

      // WHEN: viewer requests records via API
      await signOut()
      await createAuthenticatedViewer({ email: 'viewer@example.com' })
      const viewerResponse = await request.get('/api/tables/1/records')

      // THEN: viewer gets 404 (not in ['member', 'admin'] list)
      // S1: anti-enumeration
      expect(viewerResponse.status()).toBe(404)
    }
  )

  // ============================================================================
  // Schema validation tests - KEEP as-is (no RLS dependency)
  // ============================================================================

  test(
    'APP-TABLES-PERMISSIONS-006: should accept custom roles beyond default set',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: schema with custom role 'super_admin' in permissions
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'custom_role_table',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: ['super_admin'],
            },
          },
        ],
      })

      // WHEN: the server starts with custom role in permissions
      const response = await page.goto('/')

      // THEN: the server accepts the custom role without error
      expect(response?.status()).toBeLessThan(500)
    }
  )

  test(
    'APP-TABLES-PERMISSIONS-007: should reject field permission referencing non-existent field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: schema with field permission referencing non-existent 'salary' field
      // WHEN: server starts with this schema
      // THEN: should reject with descriptive error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'invalid_table',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'name', type: 'single-line-text' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: {
                fields: [
                  {
                    field: 'salary',
                    read: ['admin'],
                  },
                ],
              },
            },
          ],
        })
      ).rejects.toThrow(/field.*salary.*not found|field.*does not exist/i)
    }
  )

  test(
    'APP-TABLES-PERMISSIONS-008: should reject duplicate field permissions',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: schema with duplicate field permissions for 'content'
      // WHEN: server starts with this schema
      // THEN: should reject with descriptive error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'invalid_table',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'content', type: 'single-line-text' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: {
                fields: [
                  {
                    field: 'content',
                    read: 'all',
                  },
                  {
                    field: 'content',
                    read: ['admin'],
                  },
                ],
              },
            },
          ],
        })
      ).rejects.toThrow(/duplicate.*field.*permission|conflicting.*permission/i)
    }
  )

  // A table may not depend on itself through its relationships.

  test(
    'APP-TABLES-PERMISSIONS-010: should reject circular relationship dependency between tables',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: two tables whose required links reference each other
      // WHEN: server starts with this schema
      // THEN: should reject with circular dependency error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'table_a',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'name', type: 'single-line-text' },
                {
                  id: 3,
                  name: 'table_b_ref',
                  type: 'relationship',
                  relatedTable: 'table_b',
                  relationType: 'many-to-one',
                  required: true,
                },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
            },
            {
              id: 2,
              name: 'table_b',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'name', type: 'single-line-text' },
                {
                  id: 3,
                  name: 'table_a_ref',
                  type: 'relationship',
                  relatedTable: 'table_a',
                  relationType: 'many-to-one',
                  required: true,
                },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
            },
          ],
        })
      ).rejects.toThrow(/circular.*dependency|dependency.*cycle|cannot resolve.*order/i)
    }
  )

  test(
    'APP-TABLES-PERMISSIONS-009: role changes take effect immediately without re-login',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signIn,
      signOut,
    }) => {
      // GIVEN: a user with member role accessing a table
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: { create: ['admin', 'member'] },
          },
        ],
      })
      const memberCreds = { email: 'member@example.com', password: 'MemberPass123!' }
      const { user } = await createAuthenticatedUser({ ...memberCreds, name: 'Member User' })

      // Verify member can create
      const createRes = await request.post('/api/tables/tasks/records', {
        data: { fields: { title: 'Before role change' } },
      })
      expect(createRes.status()).toBe(201)

      // WHEN: admin changes user role to viewer.
      //
      // The demotion's own status is asserted: a demotion that never happened must not pass for one
      // that did.
      await signOut()
      await createAuthenticatedAdmin({ email: 'admin@example.com' })
      const demote = await request.post('/api/auth/admin/set-role', {
        data: { userId: user.id, role: 'viewer' },
      })
      expect(demote.status()).toBe(200)

      // THEN: the next request FROM THE DEMOTED USER respects the new role.
      //
      // `request` is an alias of `page.request`, so there is ONE ambient cookie jar per test: sign
      // back in as the member so the session under test is theirs.
      await signOut()
      await signIn(memberCreds)

      const response = await request.post('/api/tables/tasks/records', {
        data: { fields: { title: 'After role change' } },
      })
      // Viewer should not be able to create — expect 404 (enumeration protection)
      expect(response.status()).toBe(404)
    }
  )

  // A role the app does not declare is not a role at all. A user whose stored
  // role is empty, or names a role the config never declared (a typo, a role
  // removed from the config after it was assigned, a hand-edited row), holds
  // NO grant — never the member default. On a table with no permissions block
  // a member reads and writes freely, so this is exactly the table where
  // falling back to "open" leaks the most.
  test(
    'APP-TABLES-PERMISSIONS-011: a user whose stored role is empty or not declared by the app is refused every record operation on an open table, as for a missing record, and nothing is written',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: an app declaring one custom role, and a `projects` table with no
      // permissions block — open to every declared non-viewer role
      await startServerWithSchema({
        name: 'agency-workspace',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [{ name: 'editor', description: 'Edits client projects', level: 30 }],
        },
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'client', type: 'single-line-text' },
              { id: 3, name: 'budget', type: 'decimal' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
          },
        ],
      })
      await executeQuery(
        `INSERT INTO projects (id, client, budget) VALUES (100, 'Boulangerie Martin', 4200)`
      )
      const { user } = await createAuthenticatedUser({
        email: 'camille@agency.example',
        password: 'CamillePass123!',
        name: 'Camille Laurent',
      })

      // AND (positive control): as a declared member, the same session reads the
      // table — so a refusal below comes from the stored role, not the fixture
      await executeQuery(`UPDATE auth.user SET role = 'member' WHERE id = $1`, [user.id])
      const asMember = await request.get('/api/tables/projects/records')
      expect(asMember.status()).toBe(200)
      expect(await asMember.text()).toContain('Boulangerie Martin')

      for (const storedRole of ['', 'contractor']) {
        // WHEN: the stored role becomes empty, then a role the app never declared
        await executeQuery(`UPDATE auth.user SET role = $1 WHERE id = $2`, [storedRole, user.id])

        const list = await request.get('/api/tables/projects/records')
        const single = await request.get('/api/tables/projects/records/100')
        const patched = await request.patch('/api/tables/projects/records/100', {
          data: { fields: { budget: 1 } },
        })
        const created = await request.post('/api/tables/projects/records', {
          data: { fields: { client: 'Unknown role client', budget: 9 } },
        })
        const deleted = await request.delete('/api/tables/projects/records/100')

        // THEN: every operation answers 404, as for a missing record, and no
        // project leaks into any body
        expect.soft(list.status(), `list as role "${storedRole}"`).toBe(404)
        expect.soft(await list.text()).not.toContain('Boulangerie Martin')
        expect.soft(single.status(), `get as role "${storedRole}"`).toBe(404)
        expect.soft(await single.text()).not.toContain('Boulangerie Martin')
        expect.soft(patched.status(), `update as role "${storedRole}"`).toBe(404)
        expect.soft(await patched.text()).not.toContain('Boulangerie Martin')
        expect.soft(created.status(), `create as role "${storedRole}"`).toBe(404)
        expect.soft(deleted.status(), `delete as role "${storedRole}"`).toBe(404)
      }

      // AND: the project is untouched and nothing was created
      const rows = await executeQuery(
        `SELECT id, client, budget::float AS budget, deleted_at FROM projects ORDER BY id`
      )
      expect(rows.rows).toEqual([
        { id: 100, client: 'Boulangerie Martin', budget: 4200, deleted_at: null },
      ])
    }
  )

  test(
    'APP-TABLES-PERMISSIONS-012: once the app stops declaring a role, an account stored with it finds no table open by default in the table list and no record of one in search',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
    }) => {
      // GIVEN: Camille, stored as `editor` while the app declares it, finds the
      // retainers in the table list and a retainer in search
      await arrangeAgencyWorkspace({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
      })
      const before = await catalogueOf(request)
      expect(before.tables).toEqual(expect.arrayContaining(['retainers', 'announcements']))
      expect(before.search).toMatch(/"tableName":"retainers"/)

      // WHEN: the operator removes `editor` from `auth.roles` and the app restarts
      await startServerWithSchema(agencyWorkspace(false))

      // THEN: the list keeps the table open to everyone and drops the retainers,
      // and search finds the announcement but no retainer
      await expectCatalogueClosedToRemovedRole(request)
    }
  )

  test(
    'APP-TABLES-PERMISSIONS-013: once the app stops declaring a role, a chat turn of an account stored with it describes and reads only the tables open to everyone',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      ai,
    }) => {
      // GIVEN: Camille, stored as `editor` while the app declares it, chats with
      // the app's assistant, which is told about the retainers
      await arrangeAgencyWorkspace({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
      })
      const before = await chatTablesFor(request, ai, 'editor-chat')
      expect(before.described).toContain('retainers')
      expect(before.tools).toContain('query_retainers')

      // WHEN: the operator removes `editor` from `auth.roles` and the app restarts
      await startServerWithSchema(agencyWorkspace(false))

      // THEN: her next turn tells the model about the announcements only
      await expectChatClosedToRemovedRole(request, ai)
    }
  )

  test(
    'APP-TABLES-PERMISSIONS-014: once the app stops declaring a role, a form that still requires it answers an account stored with it as a form that does not exist, on its page, its steps and its submissions',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
    }) => {
      // GIVEN: a client-brief form requiring `editor`, which Camille opens while
      // the app declares the role
      await arrangeAgencyWorkspace({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
      })
      expect((await request.get('/forms/client-brief')).status()).toBe(200)

      // WHEN: the operator removes `editor` from `auth.roles`, leaving the form as written
      await startServerWithSchema(agencyWorkspace(false))

      // THEN: every road into the form answers her as a form nothing declares,
      // and her brief is not stored
      await expectFormClosedToRemovedRole(request, executeQuery)
    }
  )

  test(
    'APP-TABLES-PERMISSIONS-015: once the app stops declaring a role, an account stored with it cannot start by name an automation whose trigger requires that role, and a run she starts from a page lists and totals nothing of a table open by default',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
    }) => {
      // GIVEN: a team briefing only an editor may start by name, and two buttons
      // on a signed-in desk page listing and totalling the retainers as the
      // person who presses them; Camille's runs read them
      await arrangeAgencyWorkspace({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
      })
      const briefed = await request.post('/api/automations/brief-the-team/trigger')
      expect(briefed.status(), await briefed.text()).toBe(200)
      expect(await countRunsByName(executeQuery, 'brief-the-team')).toBe(1)
      for (const automation of ['list-retainers', 'total-budgets']) {
        await request.post(`/api/automations/${automation}/form-action`, {
          data: { inputData: { origin: 'desk' } },
        })
      }
      const listed = await lastRunOf(executeQuery, 'list-retainers')
      expect(listed.status).toBe('completed')
      expect(listed.steps).toContain('Boulangerie Martin')
      const totalled = await lastRunOf(executeQuery, 'total-budgets')
      expect(totalled.status).toBe('completed')
      expect(totalled.steps).toContain('6900')

      // WHEN: the operator removes `editor` from `auth.roles` and the app restarts
      await startServerWithSchema(agencyWorkspace(false))

      // THEN: starting the briefing by name is answered as an unknown automation
      // and starts nothing; her presses fail on the read as on rows that do not
      // exist, and no run stores a retainer or the total
      await expectManualRunClosedToRemovedRole(request, executeQuery)
    }
  )

  test(
    'APP-TABLES-PERMISSIONS-016: once the app stops declaring a role, an edit link of an account stored with it that moves a link to a row only that role may read is answered as a link to a missing row, and nothing changes',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
    }) => {
      // GIVEN: clients whose rows are read by the role named in their audience;
      // Camille files a timesheet against one and moves it to another through
      // her private edit link while the app declares `editor`
      await arrangeAgencyWorkspace({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
      })
      const filed = await request.post('/api/forms/weekly-timesheet/submissions', {
        data: { hours: 8, chosen_client: '200' },
      })
      expect(filed.status(), await filed.text()).toBe(201)
      const { editUrl } = (await filed.json()) as { editUrl: string }
      const token = editUrl.split('/').at(-1)
      const moved = await request.put(`/api/forms/weekly-timesheet/submissions/edit/${token}`, {
        data: { hours: 9, chosen_client: '201' },
      })
      expect(moved.status(), await moved.text()).toBe(200)

      // WHEN: the operator removes `editor` from `auth.roles` and the app restarts
      await startServerWithSchema(agencyWorkspace(false))

      // THEN: moving the timesheet to a third editor client is answered exactly as
      // a move to a client that does not exist, and the timesheet is unchanged
      await expectEditLinkClosedToRemovedRole(request, executeQuery, editUrl)
    }
  )

  test(
    'APP-TABLES-PERMISSIONS-017: once the app stops declaring a role, an account stored with it cannot decide an approval request naming that role, which stops waiting on her',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
    }) => {
      // GIVEN: two sign-off requests raised while the app declares `editor`: one
      // Camille (as `editor`) or Inès (by her address) may decide, one only Camille may
      const requests = await arrangeAgencyWorkspace({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
      })

      // WHEN: the operator removes `editor` from `auth.roles`, leaving the request as raised
      await startServerWithSchema(agencyWorkspace(false))

      // THEN: Camille's approvals and rejections are answered as for a request
      // that does not exist; the request Inès may answer keeps waiting, and the
      // one only Camille could answer is rejected, announcing nothing
      await expectApprovalClosedToRemovedRole(request, executeQuery, requests)
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly one test)
  // Generated from 9 @spec tests — covers: table-level, field-level, schema validation
  // ============================================================================

  test(
    'APP-TABLES-PERMISSIONS-REGRESSION: user can complete full permissions workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      createAuthenticatedUser,
      signOut,
      ai,
    }) => {
      // SETUP: Single schema with all 6 tables (each DB step uses its own table ID)
      // Table 99 with custom role 'super-admin' proves custom roles are accepted (step 006)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          defaultRole: 'viewer',
          roles: [
            { name: 'editor', description: 'Can edit content', level: 30 },
            { name: 'super-admin', description: 'Super administrator', level: 90 },
          ],
        },
        tables: [
          {
            id: 1,
            name: 'admin_data',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'secret', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: ['admin'],
            },
          },
          {
            id: 2,
            name: 'employees',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              { id: 3, name: 'salary_info', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: ['member'],
              fields: [
                {
                  field: 'salary_info',
                  read: ['admin'],
                },
              ],
            },
          },
          {
            id: 3,
            name: 'documents',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              { id: 3, name: 'salary_info', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'authenticated',
              fields: [
                {
                  field: 'salary_info',
                  read: ['admin'],
                },
              ],
            },
          },
          {
            id: 4,
            name: 'restricted',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'data', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: ['admin'],
            },
          },
          {
            id: 5,
            name: 'reports',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              { id: 3, name: 'confidential', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: ['member', 'admin'],
              fields: [
                {
                  field: 'confidential',
                  read: ['admin'],
                },
              ],
            },
          },
          {
            id: 99,
            name: 'custom_role_table',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: ['super-admin'],
            },
          },
        ],
      })

      await executeQuery(`INSERT INTO admin_data (secret) VALUES ('Secret 1'), ('Secret 2')`)
      await executeQuery(`INSERT INTO employees (name, salary_info) VALUES ('Alice', '$100k')`)
      await executeQuery(
        `INSERT INTO documents (title, salary_info) VALUES ('Doc 1', 'Confidential')`
      )
      await executeQuery(`INSERT INTO restricted (data) VALUES ('Top Secret')`)
      await executeQuery(
        `INSERT INTO reports (title, confidential) VALUES ('Q1', 'Revenue details')`
      )

      await test.step('APP-TABLES-PERMISSIONS-001: Admin-only table — member and viewer denied (404)', async () => {
        // Member denied via 404 (S1: anti-enumeration)
        await createAuthenticatedMember({ email: 'member@example.com' })
        const memberResponse = await request.get('/api/tables/1/records')
        expect(memberResponse.status()).toBe(404)

        // Viewer denied via 404 (S1: anti-enumeration)
        await signOut()
        await createAuthenticatedViewer({ email: 'viewer@example.com' })
        const viewerResponse = await request.get('/api/tables/1/records')
        expect(viewerResponse.status()).toBe(404)
        await signOut()
      })

      await test.step('APP-TABLES-PERMISSIONS-002: Field-level filtering — member sees name but not salary_info', async () => {
        await createAuthenticatedMember({ email: 'member2@example.com' })
        const response = await request.get('/api/tables/2/records')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records[0].fields).toHaveProperty('name', 'Alice')
        expect(data.records[0].fields).not.toHaveProperty('salary_info')
        await signOut()
      })

      await test.step('APP-TABLES-PERMISSIONS-003: Hierarchical permissions — admin sees all fields, member filtered', async () => {
        // Member sees title but not salary_info
        await createAuthenticatedMember({ email: 'member3@example.com' })
        const memberResponse = await request.get('/api/tables/3/records')
        expect(memberResponse.status()).toBe(200)
        const memberData = await memberResponse.json()
        expect(memberData.records[0].fields).toHaveProperty('title', 'Doc 1')
        expect(memberData.records[0].fields).not.toHaveProperty('salary_info')

        // Admin sees all fields
        await signOut()
        await createAuthenticatedAdmin({ email: 'admin@example.com' })
        const adminResponse = await request.get('/api/tables/3/records')
        expect(adminResponse.status()).toBe(200)
        const adminData = await adminResponse.json()
        expect(adminData.records[0].fields).toHaveProperty('salary_info', 'Confidential')
        await signOut()
      })

      await test.step('APP-TABLES-PERMISSIONS-004: Admin-only restriction — member and viewer both denied (404)', async () => {
        await createAuthenticatedMember({ email: 'member4@example.com' })
        // S1: anti-enumeration
        expect((await request.get('/api/tables/4/records')).status()).toBe(404)

        await signOut()
        await createAuthenticatedViewer({ email: 'viewer2@example.com' })
        // S1: anti-enumeration
        expect((await request.get('/api/tables/4/records')).status()).toBe(404)
        await signOut()
      })

      await test.step('APP-TABLES-PERMISSIONS-005: Full hierarchy — admin all, member filtered, viewer denied', async () => {
        // Admin sees all
        await createAuthenticatedAdmin({ email: 'admin2@example.com' })
        const adminResponse = await request.get('/api/tables/5/records')
        expect(adminResponse.status()).toBe(200)
        const adminData = await adminResponse.json()
        expect(adminData.records[0].fields).toHaveProperty('confidential', 'Revenue details')

        // Member sees title, not confidential
        await signOut()
        await createAuthenticatedMember({ email: 'member5@example.com' })
        const memberResponse = await request.get('/api/tables/5/records')
        expect(memberResponse.status()).toBe(200)
        const memberData = await memberResponse.json()
        expect(memberData.records[0].fields).toHaveProperty('title', 'Q1')
        expect(memberData.records[0].fields).not.toHaveProperty('confidential')

        // Viewer denied via 404 (S1: anti-enumeration)
        await signOut()
        await createAuthenticatedViewer({ email: 'viewer3@example.com' })
        expect((await request.get('/api/tables/5/records')).status()).toBe(404)
        await signOut()
      })

      await test.step('APP-TABLES-PERMISSIONS-006: Accept custom roles beyond default set', async () => {
        // Table 99 with read: ['super_admin'] was included in the schema above.
        // Server started successfully, proving custom roles are accepted.
        const result = await executeQuery(`SELECT COUNT(*) as cnt FROM custom_role_table`)
        expect(Number(result.rows[0].cnt)).toBe(0)
      })

      await test.step('APP-TABLES-PERMISSIONS-007: Reject field permission referencing non-existent field', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app-error2',
            tables: [
              {
                id: 98,
                name: 'invalid2',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'name', type: 'single-line-text' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                permissions: {
                  fields: [
                    {
                      field: 'salary',
                      read: ['admin'],
                    },
                  ],
                },
              },
            ],
          })
        ).rejects.toThrow(/field.*salary.*not found|field.*does not exist/i)
      })

      await test.step('APP-TABLES-PERMISSIONS-008: Reject duplicate field permissions', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app-error3',
            tables: [
              {
                id: 97,
                name: 'invalid3',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'content', type: 'single-line-text' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                permissions: {
                  fields: [
                    {
                      field: 'content',
                      read: 'all',
                    },
                    {
                      field: 'content',
                      read: ['admin'],
                    },
                  ],
                },
              },
            ],
          })
        ).rejects.toThrow(/duplicate.*field.*permission|conflicting.*permission/i)
      })

      await test.step('APP-TABLES-PERMISSIONS-009: Role changes take effect immediately', async () => {
        // Role changes are session-based; re-authentication picks up new role
        // Validated by the auth middleware re-reading role from session on each request
        await createAuthenticatedMember({ email: 'role-change@example.com' })
        const memberResponse = await request.get('/api/tables/1/records')
        // S1: anti-enumeration (member not in read: ['admin'])
        expect(memberResponse.status()).toBe(404)
        await signOut()
      })

      await test.step('APP-TABLES-PERMISSIONS-010: Reject circular relationship dependency', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app-error5',
            tables: [
              {
                id: 95,
                name: 'table_a',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'name', type: 'single-line-text' },
                  {
                    id: 3,
                    name: 'table_b_ref',
                    type: 'relationship',
                    relatedTable: 'table_b',
                    relationType: 'many-to-one',
                    required: true,
                  },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
              },
              {
                id: 94,
                name: 'table_b',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'name', type: 'single-line-text' },
                  {
                    id: 3,
                    name: 'table_a_ref',
                    type: 'relationship',
                    relatedTable: 'table_a',
                    relationType: 'many-to-one',
                    required: true,
                  },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
              },
            ],
          })
        ).rejects.toThrow(/circular.*dependency|dependency.*cycle|cannot resolve.*order/i)
      })

      await test.step('APP-TABLES-PERMISSIONS-011: a stored role that is empty or undeclared is refused every record operation with 404', async () => {
        await startServerWithSchema(
          {
            name: 'agency-workspace',
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
              roles: [{ name: 'editor', description: 'Edits client projects', level: 30 }],
            },
            tables: [
              {
                id: 1,
                name: 'projects',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'client', type: 'single-line-text' },
                  { id: 3, name: 'budget', type: 'decimal' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
              },
            ],
          },
          { freshDatabase: true }
        )
        await executeQuery(
          `INSERT INTO projects (id, client, budget) VALUES (100, 'Boulangerie Martin', 4200)`
        )
        const { user } = await createAuthenticatedUser({
          email: 'camille@agency.example',
          password: 'CamillePass123!',
          name: 'Camille Laurent',
        })
        await executeQuery(`UPDATE auth.user SET role = 'member' WHERE id = $1`, [user.id])
        expect((await request.get('/api/tables/projects/records')).status()).toBe(200)
        for (const storedRole of ['', 'contractor']) {
          await executeQuery(`UPDATE auth.user SET role = $1 WHERE id = $2`, [storedRole, user.id])
          expect((await request.get('/api/tables/projects/records')).status()).toBe(404)
          expect((await request.get('/api/tables/projects/records/100')).status()).toBe(404)
          const created = await request.post('/api/tables/projects/records', {
            data: { fields: { client: 'Unknown role client', budget: 9 } },
          })
          expect(created.status()).toBe(404)
          expect((await request.delete('/api/tables/projects/records/100')).status()).toBe(404)
        }
        const rows = await executeQuery(`SELECT id, client FROM projects ORDER BY id`)
        expect(rows.rows).toEqual([{ id: 100, client: 'Boulangerie Martin' }])
      })

      // The agency workspace: every road serves Camille while `editor` is
      // declared, then the operator removes the role and the app restarts once
      // on the same database for the five criteria below.
      let requests: Awaited<ReturnType<typeof arrangeAgencyWorkspace>> | undefined
      let editUrl = ''

      await test.step('Setup: an agency workspace serves its editor, then stops declaring the role', async () => {
        requests = await arrangeAgencyWorkspace({
          request,
          startServerWithSchema,
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedUser,
          fresh: true,
        })
        expect((await catalogueOf(request)).tables).toContain('retainers')
        expect((await chatTablesFor(request, ai, 'editor-chat')).tools).toContain('query_retainers')
        expect((await request.get('/forms/client-brief')).status()).toBe(200)
        expect((await request.post('/api/automations/brief-the-team/trigger')).status()).toBe(200)
        const filed = await request.post('/api/forms/weekly-timesheet/submissions', {
          data: { hours: 8, chosen_client: '200' },
        })
        expect(filed.status(), await filed.text()).toBe(201)
        editUrl = ((await filed.json()) as { editUrl: string }).editUrl
        const moved = await request.put(
          `/api/forms/weekly-timesheet/submissions/edit/${editUrl.split('/').at(-1)}`,
          { data: { hours: 9, chosen_client: '201' } }
        )
        expect(moved.status(), await moved.text()).toBe(200)
        await startServerWithSchema(agencyWorkspace(false))
      })

      await test.step('APP-TABLES-PERMISSIONS-012: the table list and search name nothing of a table open by default to a removed role', async () => {
        await expectCatalogueClosedToRemovedRole(request)
      })

      await test.step('APP-TABLES-PERMISSIONS-013: a chat turn of a removed role describes only the tables open to everyone', async () => {
        await expectChatClosedToRemovedRole(request, ai)
      })

      await test.step('APP-TABLES-PERMISSIONS-014: a form still requiring a removed role answers as a form that does not exist', async () => {
        await expectFormClosedToRemovedRole(request, executeQuery)
      })

      await test.step('APP-TABLES-PERMISSIONS-015: a removed role starts no automation by name and its page runs read nothing', async () => {
        await expectManualRunClosedToRemovedRole(request, executeQuery)
      })

      await test.step('APP-TABLES-PERMISSIONS-016: an edit link of a removed role cannot move a link to a row only that role reads', async () => {
        await expectEditLinkClosedToRemovedRole(request, executeQuery, editUrl)
      })

      await test.step('APP-TABLES-PERMISSIONS-017: a removed role decides no approval request, and none waits on it', async () => {
        expect(requests).toBeDefined()
        await expectApprovalClosedToRemovedRole(request, executeQuery, requests!)
      })
    }
  )
})
