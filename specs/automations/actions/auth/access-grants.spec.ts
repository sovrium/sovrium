/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, findRunSteps, getLatestRunByName } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { ExecuteQueryFn, ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for the access-grant operators of the Auth action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-AUTH-ACCESS-GRANTS
 *
 * The fixture is a client portal: `projects` is listed in `auth.scopeTables`,
 * and a client reads a project only through a grant naming it. A grant row
 * nobody's permissions consult would prove the write, never the meaning, so
 * `grantAccess` and `revokeAccess` are judged by what the client can LIST
 * before and after the step, and `listGrantees` by what a later step does with
 * its output.
 */

const OPERATOR = {
  email: 'margot.ops@harbourworks.example',
  password: 'MargotOps123!',
  name: 'Margot Lefèvre',
}
const NADIA = {
  email: 'nadia.client@quayside.example',
  password: 'NadiaClient123!',
  name: 'Nadia Benali',
}

/** Projects a client reads only through a grant naming them. */
const projectsTable = {
  id: 1,
  name: 'projects',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const },
    { id: 2, name: 'stage', type: 'single-line-text' as const },
  ],
  permissions: { read: ['admin', 'client'], create: ['admin'] },
  rowLevelPermissions: {
    read: {
      when: {
        field: 'id',
        operator: 'in' as const,
        value: '$currentUser.assignments.projects',
      },
    },
  },
}

const portalAuth = {
  strategies: [{ type: 'emailAndPassword' as const }],
  roles: [{ name: 'client' }, { name: 'engineer' }],
  scopeTables: ['projects'],
}

/**
 * The portal, with one automation granting and one revoking the project a
 * webhook names. `table` and `role` are written literally — the common case.
 */
const grantingPortal = {
  name: 'quayside-portal',
  auth: portalAuth,
  tables: [projectsTable],
  automations: [
    {
      name: 'grant-project',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'grant',
          type: 'auth' as const,
          operator: 'grantAccess' as const,
          props: {
            userId: '{{trigger.data.userId}}',
            table: 'projects',
            recordId: '{{trigger.data.projectId}}',
            role: 'client',
          },
        },
      ],
    },
    {
      name: 'revoke-project',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'revoke',
          type: 'auth' as const,
          operator: 'revokeAccess' as const,
          props: {
            userId: '{{trigger.data.userId}}',
            table: 'projects',
            recordId: '{{trigger.data.projectId}}',
          },
        },
      ],
    },
  ],
}

/** Create one project as the signed-in operator and return its id. */
async function createProject(request: APIRequestContext, name: string): Promise<string> {
  const created = await request.post('/api/tables/projects/records', {
    data: { fields: { name, stage: 'Survey' } },
  })
  expect(created.status()).toBe(201)
  return String(((await created.json()) as { id: string | number }).id)
}

/** The project names the signed-in account can list — `undefined` when the table answers 404. */
async function projectNamesListed(request: APIRequestContext): Promise<string[] | undefined> {
  const listed = await request.get('/api/tables/projects/records')
  if (listed.status() === 404) return undefined
  expect(listed.status()).toBe(200)
  const { records } = (await listed.json()) as {
    records: ReadonlyArray<{ fields: { name?: string } }>
  }
  return records.map((record) => String(record.fields.name)).toSorted()
}

/** The record ids of every grant an account holds, read as the signed-in operator. */
async function grantedRecordIds(request: APIRequestContext, userId: string): Promise<string[][]> {
  const listed = await request.get(`/api/tables/user_access/records?user_id=${userId}`)
  expect(listed.status()).toBe(200)
  const { records } = (await listed.json()) as {
    records: ReadonlyArray<{ fields: { record_ids: readonly string[] } }>
  }
  return records.map((record) => [...record.fields.record_ids])
}

/** The record ids of each grant an account holds, keyed by the grant's role. */
async function grantedRecordIdsByRole(
  request: APIRequestContext,
  userId: string
): Promise<Record<string, string[]>> {
  const listed = await request.get(`/api/tables/user_access/records?user_id=${userId}`)
  expect(listed.status()).toBe(200)
  const { records } = (await listed.json()) as {
    records: ReadonlyArray<{ fields: { role: string; record_ids: readonly string[] } }>
  }
  return Object.fromEntries(
    records.map((record) => [record.fields.role, [...record.fields.record_ids]])
  )
}

/**
 * The portal where a client and an engineer may both read the projects their
 * grants name, with one automation revoking a project under the role its
 * webhook names.
 */
const twoRolePortal = {
  name: 'quayside-portal',
  auth: portalAuth,
  tables: [
    { ...projectsTable, permissions: { read: ['admin', 'client', 'engineer'], create: ['admin'] } },
  ],
  automations: [
    {
      name: 'revoke-as-role',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'revoke',
          type: 'auth' as const,
          operator: 'revokeAccess' as const,
          props: {
            userId: '{{trigger.data.userId}}',
            table: 'projects',
            recordId: '{{trigger.data.projectId}}',
            role: '{{trigger.data.role}}',
          },
        },
      ],
    },
  ],
}

/** The persisted output of the latest run's first step, parsed when stored as text. */
async function firstStepOutput(
  executeQuery: ExecuteQueryFn,
  automationName: string
): Promise<Record<string, unknown>> {
  const run = await getLatestRunByName(executeQuery, automationName)
  const [step] = await findRunSteps(executeQuery, run.id)
  const output = step?.output
  return (typeof output === 'string' ? JSON.parse(output) : output) as Record<string, unknown>
}

/** Open a WebSocket subscription to `table` in the page, recording its close code. */
async function openWebSocketSink(page: Page, table: string): Promise<void> {
  await page.evaluate(async (tableName) => {
    const sink = window as unknown as { wsFrames: string; wsCloseCode: number | undefined }
    sink.wsFrames = ''
    sink.wsCloseCode = undefined
    const socket = new WebSocket(
      `${location.origin.replace(/^http/, 'ws')}/api/tables/${tableName}/subscribe`
    )
    socket.addEventListener('message', (event) => {
      sink.wsFrames += `${String(event.data)}\n`
    })
    socket.addEventListener('close', (event) => {
      sink.wsCloseCode = event.code
    })
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => resolve())
      socket.addEventListener('error', () => reject(new Error('WebSocket handshake failed')))
    })
  }, table)
}

const webSocketFrames = (page: Page) =>
  page.evaluate(() => (window as unknown as { wsFrames: string }).wsFrames)

const webSocketCloseCode = (page: Page) =>
  page.evaluate(() => (window as unknown as { wsCloseCode: number | undefined }).wsCloseCode)

/** The WebSocket close code a subscriber receives when their grant changed. */
const GRANT_CHANGED_CLOSE_CODE = 4001

/**
 * The portal with three access-grant automations whose `table` and `role` are
 * written literally, and one whose `table` and `role` arrive through the
 * payload. `misnamed` swaps one literal for a name the app does not declare as
 * a scope table or a role, in the automation and step it names.
 */
const portalToValidate = (misnamed?: {
  readonly automation: 'grant-project' | 'revoke-project' | 'project-team'
  readonly prop: 'table' | 'role'
  readonly value: string
}) => {
  const literal = (automation: string, prop: 'table' | 'role', declared: string) =>
    misnamed?.automation === automation && misnamed.prop === prop ? misnamed.value : declared
  return {
    name: 'quayside-portal',
    auth: portalAuth,
    tables: [
      projectsTable,
      {
        id: 2,
        name: 'invoices',
        fields: [{ id: 1, name: 'number', type: 'single-line-text' as const }],
      },
    ],
    automations: [
      {
        name: 'grant-project',
        trigger: { type: 'webhook' as const, method: 'POST' as const },
        actions: [
          {
            name: 'openTheProject',
            type: 'auth' as const,
            operator: 'grantAccess' as const,
            props: {
              userId: '{{trigger.data.userId}}',
              table: literal('grant-project', 'table', 'projects'),
              recordId: '{{trigger.data.projectId}}',
              role: literal('grant-project', 'role', 'client'),
            },
          },
        ],
      },
      {
        name: 'revoke-project',
        trigger: { type: 'webhook' as const, method: 'POST' as const },
        actions: [
          {
            name: 'closeTheProject',
            type: 'auth' as const,
            operator: 'revokeAccess' as const,
            props: {
              userId: '{{trigger.data.userId}}',
              table: literal('revoke-project', 'table', 'projects'),
              recordId: '{{trigger.data.projectId}}',
            },
          },
        ],
      },
      {
        name: 'project-team',
        trigger: { type: 'webhook' as const, method: 'POST' as const },
        actions: [
          {
            name: 'listTheTeam',
            type: 'auth' as const,
            operator: 'listGrantees' as const,
            props: {
              table: literal('project-team', 'table', 'projects'),
              recordId: '{{trigger.data.projectId}}',
              role: literal('project-team', 'role', 'engineer'),
            },
          },
        ],
      },
      {
        name: 'grant-named',
        trigger: { type: 'webhook' as const, method: 'POST' as const },
        actions: [
          {
            name: 'grant',
            type: 'auth' as const,
            operator: 'grantAccess' as const,
            props: {
              userId: '{{trigger.data.userId}}',
              table: '{{trigger.data.table}}',
              recordId: '{{trigger.data.recordId}}',
              role: '{{trigger.data.role}}',
            },
          },
        ],
      },
    ],
  }
}

/** The status and the full output of `sovrium validate` on one config. */
const validateConfig = async (config: unknown) => {
  const path = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const { exitCode, stdout, stderr } = await captureCliCommand('validate', [path])
    return { exitCode, output: `${stdout}\n${stderr}` }
  } finally {
    await cleanupTempConfigFile(path)
  }
}

/** The portal to validate, its revocation step naming `role` (literal or templated). */
const portalRevokingAs = (role: string) => {
  const portal = portalToValidate()
  return {
    ...portal,
    automations: portal.automations.map((automation) =>
      automation.name === 'revoke-project'
        ? {
            ...automation,
            actions: automation.actions.map((action) => ({
              ...action,
              props: { ...action.props, role },
            })),
          }
        : automation
    ),
  }
}

/** APP-AUTO-AUTH-GRANTS-009, shared by the @spec and the regression. */
const expectLiteralGrantNamesValidated = async () => {
  // GIVEN (control): the portal whose literal tables are scope tables and whose
  // literal roles are declared, beside an automation reading both from its
  // payload — valid, so each refusal below is about one value alone
  const control = await validateConfig(portalToValidate())
  expect(control.exitCode, control.output).toBe(0)

  for (const misnamed of [
    { automation: 'grant-project', step: 'openTheProject', prop: 'table', value: 'invoices' },
    { automation: 'grant-project', step: 'openTheProject', prop: 'role', value: 'partner' },
    { automation: 'revoke-project', step: 'closeTheProject', prop: 'table', value: 'invoices' },
    { automation: 'project-team', step: 'listTheTeam', prop: 'table', value: 'invoices' },
    { automation: 'project-team', step: 'listTheTeam', prop: 'role', value: 'partner' },
  ] as const) {
    const label = `${misnamed.automation} ${misnamed.prop}: ${misnamed.value}`

    // WHEN: one literal names a table auth.scopeTables does not list, or a
    // role auth.roles does not declare
    const { exitCode, output } = await validateConfig(portalToValidate(misnamed))

    // THEN: sovrium validate refuses the config
    expect(exitCode, label).not.toBe(0)

    // AND: it names the automation, the step, the value and the list it is missing from
    expect(output, label).toContain(misnamed.automation)
    expect(output, label).toContain(misnamed.step)
    expect(output, label).toContain(misnamed.value)
    expect(output, label).toContain(misnamed.prop === 'table' ? 'auth.scopeTables' : 'auth.roles')
  }
}

/**
 * The portal where a client may change only the projects she leads: she reads
 * a project through a grant naming it, and writes it only when `lead_id` is
 * hers. Two automations a client starts by hand add and remove a teammate,
 * beside the portal's webhook grant and revoke, which run as the system.
 */
const leadPortal = {
  name: 'quayside-portal',
  auth: portalAuth,
  tables: [
    {
      ...projectsTable,
      fields: [
        ...projectsTable.fields,
        { id: 3, name: 'lead_id', type: 'single-line-text' as const },
      ],
      permissions: { read: ['admin', 'client'], create: ['admin'], update: ['admin', 'client'] },
      rowLevelPermissions: {
        read: projectsTable.rowLevelPermissions.read,
        write: { when: { field: 'lead_id', operator: 'eq' as const, value: '$currentUser.id' } },
      },
    },
  ],
  automations: [
    ...grantingPortal.automations,
    {
      name: 'add-teammate',
      trigger: { type: 'manual' as const, label: 'Add a teammate', requiredRole: 'member' },
      actions: [
        {
          name: 'grant',
          type: 'auth' as const,
          operator: 'grantAccess' as const,
          props: {
            userId: '{{trigger.data.userId}}',
            table: 'projects',
            recordId: '{{trigger.data.projectId}}',
            role: 'client',
          },
        },
      ],
    },
    {
      name: 'remove-teammate',
      trigger: { type: 'manual' as const, label: 'Remove a teammate', requiredRole: 'member' },
      actions: [
        {
          name: 'revoke',
          type: 'auth' as const,
          operator: 'revokeAccess' as const,
          props: {
            userId: '{{trigger.data.userId}}',
            table: 'projects',
            recordId: '{{trigger.data.projectId}}',
          },
        },
      ],
    },
  ],
}

/** The project ids of {@link seedLeadPortal}. */
const LEAD_PROJECTS = { refit: '101', lighting: '102', wall: '103' } as const

const OMAR = {
  email: 'omar.engineer@harbourworks.example',
  password: 'OmarEngineer123!',
  name: 'Omar Haddad',
}
const LEA = { email: 'lea.client@quayside.example', password: 'LeaClient123!', name: 'Léa Moreau' }

/**
 * Seed the lead portal: Nadia leads the refit; Omar leads the lighting project
 * and the harbour wall. Nadia is granted the refit and the lighting project,
 * not the wall; Omar is granted all three; Léa holds no grant. Signs the
 * operator in, and returns the three accounts.
 */
const seedLeadPortal = async (
  fixtures: Pick<
    ServerFixtures,
    'executeQuery' | 'createAuthenticatedAdmin' | 'signUp' | 'signIn'
  > & {
    readonly request: APIRequestContext
  }
) => {
  const { request, executeQuery, createAuthenticatedAdmin, signUp, signIn } = fixtures
  await createAuthenticatedAdmin(OPERATOR)
  const { user: nadia } = await signUp(NADIA)
  const { user: omar } = await signUp(OMAR)
  const { user: lea } = await signUp(LEA)
  await executeQuery(
    `INSERT INTO projects (id, name, stage, lead_id) VALUES
      (101, 'Harbour refit', 'Survey', $1),
      (102, 'Quayside lighting', 'Survey', $2),
      (103, 'Harbour wall', 'Survey', $2)`,
    [nadia.id, omar.id]
  )
  await signIn({ email: OPERATOR.email, password: OPERATOR.password })
  const { refit, lighting, wall } = LEAD_PROJECTS
  for (const fields of [
    { user_id: nadia.id, table_slug: 'projects', record_ids: [refit, lighting], role: 'client' },
    {
      user_id: omar.id,
      table_slug: 'projects',
      record_ids: [refit, lighting, wall],
      role: 'engineer',
    },
  ]) {
    const minted = await request.post('/api/tables/user_access/records', { data: { fields } })
    expect(minted.status()).toBe(201)
  }
  return { nadia, omar, lea }
}

/** Start a teammate automation as the signed-in account, and read its answer. */
const startTeammateRun = async (
  request: APIRequestContext,
  automation: 'add-teammate' | 'remove-teammate',
  data: { readonly userId: string; readonly projectId: string }
) => {
  const response = await request.post(`/api/automations/${automation}/trigger`, { data })
  expect(response.status()).toBe(200)
  return (await response.json()) as { id: string; status: string; error?: string; output?: unknown }
}

test.describe('US-AUTOMATIONS-ACTIONS-AUTH-ACCESS-GRANTS: Access Grant Actions', () => {
  test(
    'APP-AUTO-AUTH-GRANTS-001: grantAccess gives an account a record of a scope table, and the account reads it on its next request',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signUp,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: the portal, two projects, and Nadia — a client holding no grant
      await startServerWithSchema(grantingPortal)
      await createAuthenticatedAdmin(OPERATOR)
      const refit = await createProject(request, 'Harbour refit')
      await createProject(request, 'Quayside lighting')
      const { user: nadia } = await signUp(NADIA)

      // AND (control): before the step, the projects table answers 404 to her —
      // without this the read below would pass on a table that is simply open
      await signIn({ email: NADIA.email, password: NADIA.password })
      expect(await projectNamesListed(request)).toBeUndefined()

      // WHEN: the automation grants her the refit
      const run = await request.post('/api/automations/grant-project/webhook', {
        data: { userId: nadia.id, projectId: refit },
      })
      expect(run.status()).toBe(200)

      // THEN: on her next request she reads the refit, and only the refit
      expect(await projectNamesListed(request)).toEqual(['Harbour refit'])

      // AND: the step says what it granted, and that something changed
      expect(await firstStepOutput(executeQuery, 'grant-project')).toMatchObject({
        userId: nadia.id,
        table: 'projects',
        recordId: refit,
        role: 'client',
        changed: true,
      })
    }
  )

  test(
    'APP-AUTO-AUTH-GRANTS-002: granting a record the account already holds succeeds, changes nothing, and says so in its output',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signUp,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: Nadia already granted the refit by the automation once
      await startServerWithSchema(grantingPortal)
      await createAuthenticatedAdmin(OPERATOR)
      const refit = await createProject(request, 'Harbour refit')
      const { user: nadia } = await signUp(NADIA)
      const first = await request.post('/api/automations/grant-project/webhook', {
        data: { userId: nadia.id, projectId: refit },
      })
      expect(first.status()).toBe(200)

      // WHEN: the same payload arrives again — an automation on every edit of a
      // project re-grants its team each time, so a repeat is the normal case
      const again = await request.post('/api/automations/grant-project/webhook', {
        data: { userId: nadia.id, projectId: refit },
      })

      // THEN: the step succeeds rather than failing on "already granted"…
      expect(again.status()).toBe(200)
      // …reports that nothing moved…
      expect(await firstStepOutput(executeQuery, 'grant-project')).toMatchObject({
        userId: nadia.id,
        recordId: refit,
        changed: false,
      })
      // …and her grants name the refit exactly once
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      expect((await grantedRecordIds(request, nadia.id)).flat()).toEqual([refit])
    }
  )

  test(
    'APP-AUTO-AUTH-GRANTS-003: revokeAccess takes a record away from an account, which loses it on its next request; revoking it again changes nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signUp,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: Nadia granted both projects by the automation — the lighting
      // project stays granted, a positive control on the read below
      await startServerWithSchema(grantingPortal)
      await createAuthenticatedAdmin(OPERATOR)
      const refit = await createProject(request, 'Harbour refit')
      const lighting = await createProject(request, 'Quayside lighting')
      const { user: nadia } = await signUp(NADIA)
      for (const projectId of [refit, lighting]) {
        const granted = await request.post('/api/automations/grant-project/webhook', {
          data: { userId: nadia.id, projectId },
        })
        expect(granted.status()).toBe(200)
      }
      await signIn({ email: NADIA.email, password: NADIA.password })
      expect(await projectNamesListed(request)).toEqual(['Harbour refit', 'Quayside lighting'])

      // WHEN: she leaves the refit, and the automation revokes it
      const revoked = await request.post('/api/automations/revoke-project/webhook', {
        data: { userId: nadia.id, projectId: refit },
      })

      // THEN: the step succeeds and says something changed
      expect(revoked.status()).toBe(200)
      expect(await firstStepOutput(executeQuery, 'revoke-project')).toMatchObject({
        userId: nadia.id,
        table: 'projects',
        recordId: refit,
        changed: true,
      })

      // AND: on her next request she reads the lighting project only
      expect(await projectNamesListed(request)).toEqual(['Quayside lighting'])

      // WHEN: the same revocation arrives again
      const again = await request.post('/api/automations/revoke-project/webhook', {
        data: { userId: nadia.id, projectId: refit },
      })

      // THEN: it succeeds, changes nothing, and leaves her the lighting project
      expect(again.status()).toBe(200)
      expect(await firstStepOutput(executeQuery, 'revoke-project')).toMatchObject({
        changed: false,
      })
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      expect((await grantedRecordIds(request, nadia.id)).flat()).toEqual([lighting])
    }
  )

  test(
    'APP-AUTO-AUTH-GRANTS-004: a table that is not a scope table, or a role the app does not declare, arriving through a template fails the step and grants nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: a granting automation whose table and role come from the payload —
      // the shape no validation can check ahead of the run
      await startServerWithSchema({
        ...grantingPortal,
        tables: [
          projectsTable,
          {
            id: 2,
            name: 'invoices',
            fields: [{ id: 1, name: 'number', type: 'single-line-text' as const }],
          },
        ],
        automations: [
          {
            name: 'grant-named',
            trigger: { type: 'webhook' as const, method: 'POST' as const },
            actions: [
              {
                name: 'grant',
                type: 'auth' as const,
                operator: 'grantAccess' as const,
                props: {
                  userId: '{{trigger.data.userId}}',
                  table: '{{trigger.data.table}}',
                  recordId: '{{trigger.data.recordId}}',
                  role: '{{trigger.data.role}}',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin(OPERATOR)
      const refit = await createProject(request, 'Harbour refit')
      const { user: nadia } = await signUp(NADIA)

      // AND (positive control): the same automation does grant a scope table
      // under a declared role, so each refusal below is about the value alone
      const declared = await request.post('/api/automations/grant-named/webhook', {
        data: { userId: nadia.id, table: 'projects', recordId: refit, role: 'engineer' },
      })
      expect(declared.status()).toBe(200)

      // WHEN: the payload names `invoices`, which auth.scopeTables does not list,
      // and then the role `partner`, which auth.roles does not declare
      const unscoped = await request.post('/api/automations/grant-named/webhook', {
        data: { userId: nadia.id, table: 'invoices', recordId: '1', role: 'client' },
      })
      const undeclared = await request.post('/api/automations/grant-named/webhook', {
        data: { userId: nadia.id, table: 'projects', recordId: refit, role: 'partner' },
      })

      // THEN: each step fails, so each run fails and the caller is told
      expect(unscoped.status()).toBe(500)
      expect(undeclared.status()).toBe(500)

      // AND: only the control's grant exists — nothing was written for either
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      const listed = await request.get(`/api/tables/user_access/records?user_id=${nadia.id}`)
      const { records } = (await listed.json()) as {
        records: ReadonlyArray<{ fields: { table_slug: string; role: string } }>
      }
      expect(records.map((record) => [record.fields.table_slug, record.fields.role])).toEqual([
        ['projects', 'engineer'],
      ])
    }
  )

  test(
    'APP-AUTO-AUTH-GRANTS-005: listGrantees lists the id, email, name and role of every account granted one record, and no one else',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signUp,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: the refit granted to Nadia as a client and to Omar as an engineer
      // (in a grant that also names the lighting project), and the lighting
      // project alone granted to Léa
      await startServerWithSchema({
        ...grantingPortal,
        automations: [
          {
            name: 'project-team',
            trigger: { type: 'webhook' as const, method: 'POST' as const },
            actions: [
              {
                name: 'team',
                type: 'auth' as const,
                operator: 'listGrantees' as const,
                props: { table: 'projects', recordId: '{{trigger.data.projectId}}' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin(OPERATOR)
      const refit = await createProject(request, 'Harbour refit')
      const lighting = await createProject(request, 'Quayside lighting')
      const { user: nadia } = await signUp(NADIA)
      const { user: omar } = await signUp({
        email: 'omar.engineer@harbourworks.example',
        password: 'OmarEngineer123!',
        name: 'Omar Haddad',
      })
      const { user: lea } = await signUp({
        email: 'lea.client@quayside.example',
        password: 'LeaClient123!',
        name: 'Léa Moreau',
      })
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      for (const fields of [
        { user_id: nadia.id, table_slug: 'projects', record_ids: [refit], role: 'client' },
        {
          user_id: omar.id,
          table_slug: 'projects',
          record_ids: [lighting, refit],
          role: 'engineer',
        },
        { user_id: lea.id, table_slug: 'projects', record_ids: [lighting], role: 'client' },
      ]) {
        const minted = await request.post('/api/tables/user_access/records', { data: { fields } })
        expect(minted.status()).toBe(201)
      }

      // WHEN: the automation asks who holds the refit
      const run = await request.post('/api/automations/project-team/webhook', {
        data: { projectId: refit },
      })
      expect(run.status()).toBe(200)

      // THEN: the step lists Nadia and Omar, each with the role their grant
      // carries — and not Léa, whose grant names another project
      const output = await firstStepOutput(executeQuery, 'project-team')
      expect(output['count']).toBe(2)
      const grantees = (output['grantees'] as ReadonlyArray<Record<string, unknown>>).toSorted(
        (a, b) => String(a['email']).localeCompare(String(b['email']))
      )
      expect(grantees).toEqual([
        {
          id: nadia.id,
          email: 'nadia.client@quayside.example',
          name: 'Nadia Benali',
          role: 'client',
        },
        {
          id: omar.id,
          email: 'omar.engineer@harbourworks.example',
          name: 'Omar Haddad',
          role: 'engineer',
        },
      ])
    }
  )

  test(
    'APP-AUTO-AUTH-GRANTS-006: the grantees of a record feed a loop that emails every one of them',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signUp,
      signIn,
      mailpit,
    }) => {
      // GIVEN: a project granted to two clients, a third client granted another
      // project, and an automation that tells a project's team it is ready to test
      await startServerWithSchema({
        ...grantingPortal,
        automations: [
          {
            name: 'ready-to-test',
            trigger: { type: 'webhook' as const, method: 'POST' as const },
            actions: [
              {
                name: 'team',
                type: 'auth' as const,
                operator: 'listGrantees' as const,
                props: { table: 'projects', recordId: '{{trigger.data.projectId}}' },
              },
              {
                name: 'notify',
                type: 'loop' as const,
                operator: 'each' as const,
                props: {
                  items: '{{steps.team.grantees}}',
                  actions: [
                    {
                      name: 'mail',
                      type: 'email' as const,
                      operator: 'send' as const,
                      props: {
                        to: '{{loop.item.email}}',
                        subject: 'Ready to test: {{trigger.data.projectName}}',
                        body: '<p>Hello {{loop.item.name}}, the build is ready for you to test.</p>',
                      },
                    },
                  ],
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin(OPERATOR)
      const refit = await createProject(request, 'Harbour refit')
      const lighting = await createProject(request, 'Quayside lighting')
      const team = [
        { email: mailpit.email('nadia'), password: 'NadiaClient123!', name: 'Nadia Benali' },
        { email: mailpit.email('omar'), password: 'OmarClient123!', name: 'Omar Haddad' },
      ]
      const outsider = {
        email: mailpit.email('lea'),
        password: 'LeaClient123!',
        name: 'Léa Moreau',
      }
      const ids = [] as string[]
      for (const person of [...team, outsider]) ids.push((await signUp(person)).user.id)
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      for (const [userId, projectId] of [
        [ids[0]!, refit],
        [ids[1]!, refit],
        [ids[2]!, lighting],
      ] as const) {
        const minted = await request.post('/api/tables/user_access/records', {
          data: {
            fields: {
              user_id: userId,
              table_slug: 'projects',
              record_ids: [projectId],
              role: 'client',
            },
          },
        })
        expect(minted.status()).toBe(201)
      }

      // WHEN: the refit is ready to test
      const run = await request.post('/api/automations/ready-to-test/webhook', {
        data: { projectId: refit, projectName: 'Harbour refit' },
      })
      expect(run.status()).toBe(200)

      // THEN: each member of the refit's team receives the notice, addressed by name
      for (const person of team) {
        const mail = await mailpit.waitForEmail((e) => e.To[0]?.Address === person.email)
        expect(mail.Subject).toBe('Ready to test: Harbour refit')
      }

      // AND: exactly those two were mailed — read only after both arrived, so
      // Léa's absence is an absence and not a message still in flight
      const reached = (await mailpit.getEmails()).flatMap((e) => e.To.map((a) => a.Address))
      expect(reached.toSorted()).toEqual(team.map((person) => person.email).toSorted())
    }
  )

  test(
    'APP-AUTO-AUTH-GRANTS-007: grants and revocations of one account’s grant arriving at the same time all take effect — a revoked record is never brought back by a concurrent grant',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: Nadia granted six projects in ONE grant, and six more projects she does not hold
      await startServerWithSchema(grantingPortal)
      await createAuthenticatedAdmin(OPERATOR)
      const held: string[] = []
      for (const name of ['Pier 1', 'Pier 2', 'Pier 3', 'Pier 4', 'Pier 5', 'Pier 6']) {
        held.push(await createProject(request, `${name} refit`))
      }
      const added: string[] = []
      for (const name of ['Quay A', 'Quay B', 'Quay C', 'Quay D', 'Quay E', 'Quay F']) {
        added.push(await createProject(request, `${name} lighting`))
      }
      const { user: nadia } = await signUp(NADIA)
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      const minted = await request.post('/api/tables/user_access/records', {
        data: {
          fields: { user_id: nadia.id, table_slug: 'projects', record_ids: held, role: 'client' },
        },
      })
      expect(minted.status()).toBe(201)

      // WHEN: a burst of webhooks revokes the first three piers and grants the six
      // quays — all at once, as a bulk reassignment fires one run per record
      const revoked = held.slice(0, 3)
      const runs = await Promise.all([
        ...revoked.map((projectId) =>
          request.post('/api/automations/revoke-project/webhook', {
            data: { userId: nadia.id, projectId },
          })
        ),
        ...added.map((projectId) =>
          request.post('/api/automations/grant-project/webhook', {
            data: { userId: nadia.id, projectId },
          })
        ),
      ])

      // THEN: every run succeeds
      expect(runs.map((run) => run.status())).toEqual(runs.map(() => 200))

      // AND: her grants name exactly the three piers left and the six quays — no
      // revoked pier came back, and no granted quay was lost
      const finalRecords = (await grantedRecordIds(request, nadia.id)).flat().toSorted()
      expect(finalRecords).toEqual([...held.slice(3), ...added].toSorted())
      for (const projectId of revoked) expect(finalRecords).not.toContain(projectId)
    }
  )

  test(
    'APP-AUTO-AUTH-GRANTS-008: revokeAccess closes the account’s open realtime connection at once, as revoking through the access-grant routes does',
    { tag: ['@spec', '@domain:automations'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: Nadia granted the refit, listening to the projects over a WebSocket
      await startServerWithSchema(grantingPortal)
      await createAuthenticatedAdmin(OPERATOR)
      const refit = await createProject(request, 'Harbour refit')
      const { user: nadia } = await signUp(NADIA)
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      const granted = await request.post('/api/automations/grant-project/webhook', {
        data: { userId: nadia.id, projectId: refit },
      })
      expect(granted.status()).toBe(200)
      await signIn({ email: NADIA.email, password: NADIA.password })
      await page.goto('/')
      await openWebSocketSink(page, 'projects')
      await expect.poll(() => webSocketFrames(page)).toContain('"type":"subscribed"')

      // AND (control): the socket is open, so the close below is the revocation's doing
      expect(await webSocketCloseCode(page)).toBeUndefined()

      // WHEN: the automation revokes the refit
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      const revoked = await request.post('/api/automations/revoke-project/webhook', {
        data: { userId: nadia.id, projectId: refit },
      })
      expect(revoked.status()).toBe(200)

      // THEN: her socket is closed with the grant-changed code within seconds —
      // well inside the 30-second periodic re-check, which would otherwise be
      // the only thing to catch the change
      await expect
        .poll(() => webSocketCloseCode(page), { timeout: 5000, intervals: [250] })
        .toBe(GRANT_CHANGED_CLOSE_CODE)
    }
  )

  test(
    'APP-AUTO-AUTH-GRANTS-010: listGrantees in a run someone started by hand lists the grantees of a record she may read, and fails alike with Resource not found on one she may not read or that does not exist',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: the portal, with a "who works on this project" automation a
      // client may start by hand; the refit granted to Nadia and Omar, and the
      // lighting project granted to Omar and Léa only
      await startServerWithSchema({
        ...grantingPortal,
        automations: [
          {
            name: 'project-team',
            trigger: {
              type: 'manual' as const,
              label: 'Who works on this project',
              requiredRole: 'member',
            },
            actions: [
              {
                name: 'team',
                type: 'auth' as const,
                operator: 'listGrantees' as const,
                props: { table: 'projects', recordId: '{{trigger.data.projectId}}' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin(OPERATOR)
      const refit = await createProject(request, 'Harbour refit')
      const lighting = await createProject(request, 'Quayside lighting')
      const { user: nadia } = await signUp(NADIA)
      const { user: omar } = await signUp({
        email: 'omar.engineer@harbourworks.example',
        password: 'OmarEngineer123!',
        name: 'Omar Haddad',
      })
      const { user: lea } = await signUp({
        email: 'lea.client@quayside.example',
        password: 'LeaClient123!',
        name: 'Léa Moreau',
      })
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      for (const fields of [
        { user_id: nadia.id, table_slug: 'projects', record_ids: [refit], role: 'client' },
        {
          user_id: omar.id,
          table_slug: 'projects',
          record_ids: [lighting, refit],
          role: 'engineer',
        },
        { user_id: lea.id, table_slug: 'projects', record_ids: [lighting], role: 'client' },
      ]) {
        const minted = await request.post('/api/tables/user_access/records', { data: { fields } })
        expect(minted.status()).toBe(201)
      }

      // WHEN: Nadia asks who works on the lighting project, and on a project that does not exist
      await signIn({ email: NADIA.email, password: NADIA.password })
      const start = async (projectId: string) => {
        const response = await request.post('/api/automations/project-team/trigger', {
          data: { projectId },
        })
        expect(response.status()).toBe(200)
        return (await response.json()) as {
          id: string
          status: string
          error?: string
          output?: unknown
        }
      }
      const onHidden = await start(lighting)
      const onMissing = await start('999999')

      // THEN: both runs fail with Resource not found, word for word alike, and
      // hand her no grantee
      for (const run of [onHidden, onMissing]) {
        expect({ status: run.status, error: run.error, output: run.output }).toEqual({
          status: 'failed',
          error: 'Resource not found',
          output: undefined,
        })
      }

      // AND: the run's detail, read by her, names no one granted the lighting project
      const detail = await request.get(`/api/automations/runs/${onHidden.id}`).then((r) => r.text())
      expect(detail).not.toContain('lea.client@quayside.example')
      expect(detail).not.toContain('Léa Moreau')
      expect(detail).not.toContain('omar.engineer@harbourworks.example')

      // WHEN (control): she asks who works on the refit, which she may read
      const onReadable = await start(refit)

      // THEN (control): the run lists Nadia and Omar
      expect(onReadable.status).toBe('completed')
      const listed = onReadable.output as { count: number; grantees: { email: string }[] }
      expect(listed.count).toBe(2)
      expect(listed.grantees.map((grantee) => grantee.email).toSorted()).toEqual([
        'nadia.client@quayside.example',
        'omar.engineer@harbourworks.example',
      ])
    }
  )

  test(
    'APP-AUTO-AUTH-GRANTS-011: grantAccess and revokeAccess in a run someone started by hand change the grants of a record she may update, and fail alike with Resource not found, changing nothing, on a record she may read but not update, one she may not read, or one that does not exist',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      signUp,
      signIn,
    }) => {
      // GIVEN: the lead portal — Nadia leads the refit and is granted the
      // lighting project, which Omar leads; the harbour wall is Omar's and
      // hidden from her; Omar is granted all three; Léa holds no grant
      await startServerWithSchema(leadPortal)
      const { omar, lea } = await seedLeadPortal({
        request,
        executeQuery,
        createAuthenticatedAdmin,
        signUp,
        signIn,
      })
      const { refit, lighting, wall } = LEAD_PROJECTS

      // AND (control): the records API agrees — Nadia may change the refit,
      // may read but not change the lighting project, and may not read the wall
      await signIn({ email: NADIA.email, password: NADIA.password })
      const patched = async (projectId: string) =>
        (
          await request.patch(`/api/tables/projects/records/${projectId}`, {
            data: { fields: { stage: 'Survey' } },
          })
        ).status()
      expect(await patched(refit)).toBe(200)
      expect((await request.get(`/api/tables/projects/records/${lighting}`)).status()).toBe(200)
      expect(await patched(lighting)).toBe(404)
      expect((await request.get(`/api/tables/projects/records/${wall}`)).status()).toBe(404)

      // WHEN: she adds Léa to, and removes Omar from, the lighting project, the
      // harbour wall, and a project that does not exist
      const refused = []
      for (const projectId of [lighting, wall, '999999']) {
        refused.push(await startTeammateRun(request, 'add-teammate', { userId: lea.id, projectId }))
        refused.push(
          await startTeammateRun(request, 'remove-teammate', { userId: omar.id, projectId })
        )
      }

      // THEN: the six runs fail with Resource not found, word for word alike,
      // and report no grant
      for (const run of refused) {
        expect({ status: run.status, error: run.error, output: run.output }).toEqual({
          status: 'failed',
          error: 'Resource not found',
          output: undefined,
        })
      }

      // AND: the run detail she reads names no grantee and does not say
      // whether the project exists
      for (const run of refused) {
        const detail = await request.get(`/api/automations/runs/${run.id}`).then((r) => r.text())
        expect(detail).not.toContain('does not exist')
        expect(detail).not.toContain('"changed"')
        expect(detail).not.toContain(LEA.email)
        expect(detail).not.toContain(OMAR.email)
      }

      // AND: no grant changed — Léa holds none, Omar keeps all three projects
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      expect(await grantedRecordIds(request, lea.id)).toEqual([])
      expect((await grantedRecordIds(request, omar.id)).flat().toSorted()).toEqual(
        [refit, lighting, wall].toSorted()
      )

      // WHEN (control): she adds Léa to, and removes Omar from, the refit she leads
      await signIn({ email: NADIA.email, password: NADIA.password })
      const added = await startTeammateRun(request, 'add-teammate', {
        userId: lea.id,
        projectId: refit,
      })
      const removed = await startTeammateRun(request, 'remove-teammate', {
        userId: omar.id,
        projectId: refit,
      })

      // THEN (control): both complete, and the grants follow
      expect(added).toMatchObject({ status: 'completed', output: { changed: true } })
      expect(removed).toMatchObject({ status: 'completed', output: { changed: true } })
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      expect(await grantedRecordIds(request, lea.id)).toEqual([[refit]])
      expect((await grantedRecordIds(request, omar.id)).flat().toSorted()).toEqual(
        [lighting, wall].toSorted()
      )

      // WHEN (control): a webhook, which nobody starts, grants Léa the harbour wall
      const hooked = await request.post('/api/automations/grant-project/webhook', {
        data: { userId: lea.id, projectId: wall },
      })

      // THEN (control): the system's grant still takes effect
      expect(hooked.ok()).toBe(true)
      expect((await grantedRecordIds(request, lea.id)).flat().toSorted()).toEqual(
        [refit, wall].toSorted()
      )
    }
  )

  test(
    'APP-AUTO-AUTH-GRANTS-012: revokeAccess given a role takes the record out of that role’s grant only, and the account keeps reading it under its other role; revoking it again under that role changes nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signUp,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: a portal where a client and an engineer may both read projects,
      // and an automation revoking a project from an account under the role
      // the webhook names
      await startServerWithSchema(twoRolePortal)
      await createAuthenticatedAdmin(OPERATOR)
      const refit = await createProject(request, 'Harbour refit')
      const lighting = await createProject(request, 'Quayside lighting')
      const { user: nadia } = await signUp(NADIA)
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })

      // AND: Nadia holds the refit twice — she runs its works as an engineer and
      // signs it off as the client — and the lighting project as an engineer only
      for (const fields of [
        { user_id: nadia.id, table_slug: 'projects', record_ids: [refit], role: 'client' },
        {
          user_id: nadia.id,
          table_slug: 'projects',
          record_ids: [refit, lighting],
          role: 'engineer',
        },
      ]) {
        const minted = await request.post('/api/tables/user_access/records', { data: { fields } })
        expect(minted.status()).toBe(201)
      }
      await signIn({ email: NADIA.email, password: NADIA.password })
      expect(await projectNamesListed(request)).toEqual(['Harbour refit', 'Quayside lighting'])

      // WHEN: she is taken off the refit's works — the automation revokes it
      // under the engineer role only
      const revoked = await request.post('/api/automations/revoke-as-role/webhook', {
        data: { userId: nadia.id, projectId: refit, role: 'engineer' },
      })

      // THEN: the step succeeds, says something changed, and names the role
      expect(revoked.status()).toBe(200)
      expect(await firstStepOutput(executeQuery, 'revoke-as-role')).toMatchObject({
        userId: nadia.id,
        table: 'projects',
        recordId: refit,
        role: 'engineer',
        changed: true,
      })

      // AND: her engineer grant names the lighting project alone, and her client
      // grant still names the refit
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      expect(await grantedRecordIdsByRole(request, nadia.id)).toEqual({
        client: [refit],
        engineer: [lighting],
      })

      // AND: on her next request she still reads the refit — as its client
      await signIn({ email: NADIA.email, password: NADIA.password })
      expect(await projectNamesListed(request)).toEqual(['Harbour refit', 'Quayside lighting'])

      // WHEN: the same revocation arrives again, and a revocation of the lighting
      // project under the client role, which she never held it under
      const again = await request.post('/api/automations/revoke-as-role/webhook', {
        data: { userId: nadia.id, projectId: refit, role: 'engineer' },
      })
      expect(again.status()).toBe(200)
      expect(await firstStepOutput(executeQuery, 'revoke-as-role')).toMatchObject({
        changed: false,
      })
      const notHeld = await request.post('/api/automations/revoke-as-role/webhook', {
        data: { userId: nadia.id, projectId: lighting, role: 'client' },
      })

      // THEN: both succeed and change nothing — her grants are as they were
      expect(notHeld.status()).toBe(200)
      expect(await firstStepOutput(executeQuery, 'revoke-as-role')).toMatchObject({
        recordId: lighting,
        role: 'client',
        changed: false,
      })
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      expect(await grantedRecordIdsByRole(request, nadia.id)).toEqual({
        client: [refit],
        engineer: [lighting],
      })
    }
  )

  test(
    'APP-AUTO-AUTH-GRANTS-REGRESSION: an automation grants, revokes and lists access to a scoped record, idempotently, and refuses an unscoped table',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signUp,
      signIn,
      executeQuery,
      mailpit,
    }) => {
      await startServerWithSchema({
        ...grantingPortal,
        automations: [
          ...grantingPortal.automations,
          {
            name: 'grant-named',
            trigger: { type: 'webhook' as const, method: 'POST' as const },
            actions: [
              {
                name: 'grant',
                type: 'auth' as const,
                operator: 'grantAccess' as const,
                props: {
                  userId: '{{trigger.data.userId}}',
                  table: '{{trigger.data.table}}',
                  recordId: '{{trigger.data.recordId}}',
                  role: 'client',
                },
              },
            ],
          },
          {
            name: 'ready-to-test',
            trigger: { type: 'webhook' as const, method: 'POST' as const },
            actions: [
              {
                name: 'team',
                type: 'auth' as const,
                operator: 'listGrantees' as const,
                props: { table: 'projects', recordId: '{{trigger.data.projectId}}' },
              },
              {
                name: 'notify',
                type: 'loop' as const,
                operator: 'each' as const,
                props: {
                  items: '{{steps.team.grantees}}',
                  actions: [
                    {
                      name: 'mail',
                      type: 'email' as const,
                      operator: 'send' as const,
                      props: {
                        to: '{{loop.item.email}}',
                        subject: 'Ready to test: {{trigger.data.projectName}}',
                        body: '<p>Hello {{loop.item.name}}, the build is ready.</p>',
                      },
                    },
                  ],
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin(OPERATOR)
      const refit = await createProject(request, 'Harbour refit')
      const lighting = await createProject(request, 'Quayside lighting')
      const client = {
        email: mailpit.email('nadia'),
        password: NADIA.password,
        name: NADIA.name,
      }
      const { user: nadia } = await signUp(client)

      await test.step('APP-AUTO-AUTH-GRANTS-001: grantAccess opens the project to the client', async () => {
        await signIn({ email: client.email, password: client.password })
        expect(await projectNamesListed(request)).toBeUndefined()
        for (const projectId of [refit, lighting]) {
          const run = await request.post('/api/automations/grant-project/webhook', {
            data: { userId: nadia.id, projectId },
          })
          expect(run.status()).toBe(200)
        }
        expect(await projectNamesListed(request)).toEqual(['Harbour refit', 'Quayside lighting'])
      })

      await test.step('APP-AUTO-AUTH-GRANTS-002: granting again changes nothing', async () => {
        const again = await request.post('/api/automations/grant-project/webhook', {
          data: { userId: nadia.id, projectId: refit },
        })
        expect(again.status()).toBe(200)
        expect(await firstStepOutput(executeQuery, 'grant-project')).toMatchObject({
          changed: false,
        })
      })

      await test.step('APP-AUTO-AUTH-GRANTS-004: an unscoped table fails the step', async () => {
        const unscoped = await request.post('/api/automations/grant-named/webhook', {
          data: { userId: nadia.id, table: 'invoices', recordId: '1' },
        })
        expect(unscoped.status()).toBe(500)
      })

      await test.step('APP-AUTO-AUTH-GRANTS-005: listGrantees lists the refit team', async () => {
        const run = await request.post('/api/automations/ready-to-test/webhook', {
          data: { projectId: refit, projectName: 'Harbour refit' },
        })
        expect(run.status()).toBe(200)
        const steps = await findRunSteps(
          executeQuery,
          (await getLatestRunByName(executeQuery, 'ready-to-test')).id
        )
        const output = steps[0]?.output
        const parsed = (typeof output === 'string' ? JSON.parse(output) : output) as {
          grantees: ReadonlyArray<Record<string, unknown>>
          count: number
        }
        expect(parsed.count).toBe(1)
        expect(parsed.grantees).toEqual([
          { id: nadia.id, email: client.email, name: client.name, role: 'client' },
        ])
      })

      await test.step('APP-AUTO-AUTH-GRANTS-006: the grantees are emailed', async () => {
        const mail = await mailpit.waitForEmail((e) => e.To[0]?.Address === client.email)
        expect(mail.Subject).toBe('Ready to test: Harbour refit')
      })

      await test.step('APP-AUTO-AUTH-GRANTS-003: revokeAccess closes the project again', async () => {
        const revoked = await request.post('/api/automations/revoke-project/webhook', {
          data: { userId: nadia.id, projectId: refit },
        })
        expect(revoked.status()).toBe(200)
        expect(await projectNamesListed(request)).toEqual(['Quayside lighting'])
      })

      await test.step('APP-AUTO-AUTH-GRANTS-008: revokeAccess closes the open realtime connection at once', async () => {
        const regranted = await request.post('/api/automations/grant-project/webhook', {
          data: { userId: nadia.id, projectId: refit },
        })
        expect(regranted.status()).toBe(200)
        await page.goto('/')
        await openWebSocketSink(page, 'projects')
        await expect.poll(() => webSocketFrames(page)).toContain('"type":"subscribed"')
        const revoked = await request.post('/api/automations/revoke-project/webhook', {
          data: { userId: nadia.id, projectId: refit },
        })
        expect(revoked.status()).toBe(200)
        await expect
          .poll(() => webSocketCloseCode(page), { timeout: 5000, intervals: [250] })
          .toBe(GRANT_CHANGED_CLOSE_CODE)
      })

      // A config check, no server
      await test.step('APP-AUTO-AUTH-GRANTS-009: a literal table or role the app does not declare is refused, naming the automation and the step', async () => {
        await expectLiteralGrantNamesValidated()
      })

      await test.step('APP-AUTO-AUTH-GRANTS-013: a literal role on revokeAccess the app does not declare is refused', async () => {
        for (const role of ['engineer', '{{trigger.data.role}}']) {
          const control = await validateConfig(portalRevokingAs(role))
          expect(control.exitCode, `${role}: ${control.output}`).toBe(0)
        }
        const { exitCode, output } = await validateConfig(portalRevokingAs('partner'))
        expect(exitCode, output).not.toBe(0)
        expect(output).toContain('closeTheProject')
        expect(output).toContain('auth.roles')
      })

      // A reboot step: the two-role portal, on a database of its own
      await test.step('APP-AUTO-AUTH-GRANTS-012: revokeAccess given a role takes the record from that role’s grant only', async () => {
        await startServerWithSchema(twoRolePortal, { freshDatabase: true })
        await createAuthenticatedAdmin(OPERATOR)
        const refit = await createProject(request, 'Harbour refit')
        const lighting = await createProject(request, 'Quayside lighting')
        const { user: nadia } = await signUp(NADIA)
        await signIn({ email: OPERATOR.email, password: OPERATOR.password })
        for (const fields of [
          { user_id: nadia.id, table_slug: 'projects', record_ids: [refit], role: 'client' },
          {
            user_id: nadia.id,
            table_slug: 'projects',
            record_ids: [refit, lighting],
            role: 'engineer',
          },
        ]) {
          const minted = await request.post('/api/tables/user_access/records', { data: { fields } })
          expect(minted.status()).toBe(201)
        }
        const revoke = (projectId: string, role: string) =>
          request.post('/api/automations/revoke-as-role/webhook', {
            data: { userId: nadia.id, projectId, role },
          })
        expect((await revoke(refit, 'engineer')).status()).toBe(200)
        expect(await firstStepOutput(executeQuery, 'revoke-as-role')).toMatchObject({
          recordId: refit,
          role: 'engineer',
          changed: true,
        })
        expect((await revoke(lighting, 'client')).status()).toBe(200)
        expect(await firstStepOutput(executeQuery, 'revoke-as-role')).toMatchObject({
          changed: false,
        })
        expect(await grantedRecordIdsByRole(request, nadia.id)).toEqual({
          client: [refit],
          engineer: [lighting],
        })
      })

      // APP-AUTO-AUTH-GRANTS-REGRESSION-2: on a database of its own
      await test.step('APP-AUTO-AUTH-GRANTS-007: concurrent grants and revocations all take effect', async () => {
        await startServerWithSchema(grantingPortal, { freshDatabase: true })
        await createAuthenticatedAdmin(OPERATOR)
        const held: string[] = []
        for (const name of ['Pier 1', 'Pier 2', 'Pier 3', 'Pier 4']) {
          held.push(await createProject(request, `${name} refit`))
        }
        const added: string[] = []
        for (const name of ['Quay A', 'Quay B', 'Quay C', 'Quay D']) {
          added.push(await createProject(request, `${name} lighting`))
        }
        const { user: nadia } = await signUp(NADIA)
        await signIn({ email: OPERATOR.email, password: OPERATOR.password })
        const minted = await request.post('/api/tables/user_access/records', {
          data: {
            fields: { user_id: nadia.id, table_slug: 'projects', record_ids: held, role: 'client' },
          },
        })
        expect(minted.status()).toBe(201)
        await Promise.all([
          ...held.slice(0, 2).map((projectId) =>
            request.post('/api/automations/revoke-project/webhook', {
              data: { userId: nadia.id, projectId },
            })
          ),
          ...added.map((projectId) =>
            request.post('/api/automations/grant-project/webhook', {
              data: { userId: nadia.id, projectId },
            })
          ),
        ])
        expect((await grantedRecordIds(request, nadia.id)).flat().toSorted()).toEqual(
          [...held.slice(2), ...added].toSorted()
        )
      })

      // APP-AUTO-AUTH-GRANTS-REGRESSION-3, on a database of its own
      {
        // GIVEN: the portal with a hand-started listGrantees, the refit granted
        // to Nadia, and the lighting project granted to Léa alone
        await startServerWithSchema(
          {
            ...grantingPortal,
            automations: [
              {
                name: 'project-team',
                trigger: {
                  type: 'manual' as const,
                  label: 'Who works on this project',
                  requiredRole: 'member',
                },
                actions: [
                  {
                    name: 'team',
                    type: 'auth' as const,
                    operator: 'listGrantees' as const,
                    props: { table: 'projects', recordId: '{{trigger.data.projectId}}' },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin(OPERATOR)
        const refit = await createProject(request, 'Harbour refit')
        const lighting = await createProject(request, 'Quayside lighting')
        const { user: nadia } = await signUp(NADIA)
        const { user: lea } = await signUp({
          email: 'lea.client@quayside.example',
          password: 'LeaClient123!',
          name: 'Léa Moreau',
        })
        await signIn({ email: OPERATOR.email, password: OPERATOR.password })
        for (const fields of [
          { user_id: nadia.id, table_slug: 'projects', record_ids: [refit], role: 'client' },
          { user_id: lea.id, table_slug: 'projects', record_ids: [lighting], role: 'client' },
        ]) {
          const minted = await request.post('/api/tables/user_access/records', {
            data: { fields },
          })
          expect(minted.status()).toBe(201)
        }
        await signIn({ email: NADIA.email, password: NADIA.password })

        await test.step('APP-AUTO-AUTH-GRANTS-REGRESSION-3: a client asks by hand who works on a project, and is told only for the projects she sees — APP-AUTO-AUTH-GRANTS-010: a project she may not see is refused, hers is listed', async () => {
          const hidden = await request
            .post('/api/automations/project-team/trigger', { data: { projectId: lighting } })
            .then((r) => r.json())
          expect({ status: hidden.status, error: hidden.error }).toEqual({
            status: 'failed',
            error: 'Resource not found',
          })
          expect(JSON.stringify(hidden)).not.toContain('lea.client@quayside.example')
          const own = await request
            .post('/api/automations/project-team/trigger', { data: { projectId: refit } })
            .then((r) => r.json())
          expect(own).toMatchObject({ status: 'completed', output: { count: 1 } })
        })
      }

      // APP-AUTO-AUTH-GRANTS-REGRESSION-4, on a database of its own
      {
        // GIVEN: the lead portal, Nadia leading the refit and reading the
        // lighting project Omar leads
        await startServerWithSchema(leadPortal, { freshDatabase: true })
        const { omar, lea } = await seedLeadPortal({
          request,
          executeQuery,
          createAuthenticatedAdmin,
          signUp,
          signIn,
        })
        const { refit, lighting, wall } = LEAD_PROJECTS
        await signIn({ email: NADIA.email, password: NADIA.password })

        await test.step('APP-AUTO-AUTH-GRANTS-REGRESSION-4: a project lead adds and removes teammates by hand, only on the projects she may change — APP-AUTO-AUTH-GRANTS-011: a project she may read but not change, one she may not read and a missing one are refused alike', async () => {
          for (const projectId of [lighting, wall, '999999']) {
            for (const run of [
              await startTeammateRun(request, 'add-teammate', { userId: lea.id, projectId }),
              await startTeammateRun(request, 'remove-teammate', { userId: omar.id, projectId }),
            ]) {
              expect({ status: run.status, error: run.error }).toEqual({
                status: 'failed',
                error: 'Resource not found',
              })
            }
          }
        })

        await test.step('APP-AUTO-AUTH-GRANTS-011: on the project she leads, the teammate is added and removed', async () => {
          await startTeammateRun(request, 'add-teammate', { userId: lea.id, projectId: refit })
          await startTeammateRun(request, 'remove-teammate', { userId: omar.id, projectId: refit })
          await signIn({ email: OPERATOR.email, password: OPERATOR.password })
          expect(await grantedRecordIds(request, lea.id)).toEqual([[refit]])
          expect((await grantedRecordIds(request, omar.id)).flat().toSorted()).toEqual(
            [lighting, wall].toSorted()
          )
        })

        await test.step('APP-AUTO-AUTH-GRANTS-014: a webhook grant naming a missing or trashed project fails the step and grants nothing; by hand it is Resource not found', async () => {
          await executeQuery('UPDATE projects SET deleted_at = CURRENT_TIMESTAMP WHERE id = $1', [
            Number(wall),
          ])
          for (const projectId of ['999999', wall]) {
            const hooked = await request.post('/api/automations/grant-project/webhook', {
              data: { userId: lea.id, projectId },
            })
            expect(hooked.status(), projectId).toBe(500)
            const run = await getLatestRunByName(executeQuery, 'grant-project')
            const [step] = await findRunSteps(executeQuery, run.id)
            expect(step?.error, projectId).toBe(
              `auth.grantAccess: recordId '${projectId}' is no record of 'projects'`
            )
          }
          expect(await grantedRecordIds(request, lea.id)).toEqual([[refit]])
          await signIn({ email: NADIA.email, password: NADIA.password })
          const byHand = await startTeammateRun(request, 'add-teammate', {
            userId: lea.id,
            projectId: wall,
          })
          expect({ status: byHand.status, error: byHand.error }).toEqual({
            status: 'failed',
            error: 'Resource not found',
          })
        })
      }
    }
  )

  test(
    'APP-AUTO-AUTH-GRANTS-009: sovrium validate refuses a literal table that is not a scope table, or a literal role the app does not declare, in grantAccess, revokeAccess and listGrantees, naming the automation and the step',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: the portal, valid, with literal and templated grant actions
      // WHEN: one literal table or role at a time is swapped for an undeclared one
      // THEN: sovrium validate refuses each, naming the automation, the step,
      // the value and the list it is missing from; the templated values pass
      await expectLiteralGrantNamesValidated()
    }
  )

  test(
    'APP-AUTO-AUTH-GRANTS-013: sovrium validate refuses a literal role on revokeAccess that the app does not declare, naming the automation and the step; a declared or templated role is accepted',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN (control): the portal whose revocation names a declared role, and
      // the same revocation naming its role through a template — both valid
      for (const role of ['engineer', '{{trigger.data.role}}']) {
        const control = await validateConfig(portalRevokingAs(role))
        expect(control.exitCode, `${role}: ${control.output}`).toBe(0)
      }

      // WHEN: the revocation names, literally, a role auth.roles does not declare
      const { exitCode, output } = await validateConfig(portalRevokingAs('partner'))

      // THEN: sovrium validate refuses the config
      expect(exitCode, output).not.toBe(0)

      // AND: it names the automation, the step, the role and the list it is missing from
      expect(output).toContain('revoke-project')
      expect(output).toContain('closeTheProject')
      expect(output).toContain('partner')
      expect(output).toContain('auth.roles')
    }
  )

  test(
    'APP-AUTO-AUTH-GRANTS-014: grantAccess in a run nobody started fails the step on a record that does not exist or is in the trash, naming the table and the id, and grants nothing; a hand-started run is refused with Resource not found',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      signUp,
      signIn,
    }) => {
      // GIVEN: the lead portal — Nadia leads the refit; Léa holds no grant —
      // and the refit then moved to the trash
      await startServerWithSchema(leadPortal)
      const { lea } = await seedLeadPortal({
        request,
        executeQuery,
        createAuthenticatedAdmin,
        signUp,
        signIn,
      })
      const { refit, lighting } = LEAD_PROJECTS
      await executeQuery('UPDATE projects SET deleted_at = CURRENT_TIMESTAMP WHERE id = $1', [
        Number(refit),
      ])

      // AND (control): the records API agrees the refit is gone, and the
      // webhook does grant Léa a project that exists, so each refusal below is
      // about the record alone
      expect((await request.get(`/api/tables/projects/records/${refit}`)).status()).toBe(404)
      const granted = await request.post('/api/automations/grant-project/webhook', {
        data: { userId: lea.id, projectId: lighting },
      })
      expect(granted.status()).toBe(200)

      for (const projectId of ['999999', refit]) {
        // WHEN: a webhook, which nobody starts, grants Léa a project that never
        // existed, then the one in the trash
        const hooked = await request.post('/api/automations/grant-project/webhook', {
          data: { userId: lea.id, projectId },
        })

        // THEN: the step fails, so the run fails and the caller is told
        expect(hooked.status(), projectId).toBe(500)

        // AND: the run history names the table and the id, in the same words
        // for an id that names nothing and for a record in the trash
        const run = await getLatestRunByName(executeQuery, 'grant-project')
        const [step] = await findRunSteps(executeQuery, run.id)
        expect({ run: run.status, step: step?.status, error: step?.error }, projectId).toEqual({
          run: 'failed',
          step: 'failed',
          error: `auth.grantAccess: recordId '${projectId}' is no record of 'projects'`,
        })
      }

      // AND: nothing was granted — Léa holds only the control's project
      expect(await grantedRecordIds(request, lea.id)).toEqual([[lighting]])

      // WHEN: Nadia, who led the refit, adds Léa to it by hand
      await signIn({ email: NADIA.email, password: NADIA.password })
      const byHand = await startTeammateRun(request, 'add-teammate', {
        userId: lea.id,
        projectId: refit,
      })

      // THEN: the run is refused with the records API's own answer, as for any
      // record she may not reach, and grants nothing
      expect({ status: byHand.status, error: byHand.error }).toEqual({
        status: 'failed',
        error: 'Resource not found',
      })
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      expect(await grantedRecordIds(request, lea.id)).toEqual([[lighting]])
    }
  )
})
