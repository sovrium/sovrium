/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { request as playwrightRequest } from '@playwright/test'
import { test, expect, freshOnFirstBoot } from '@/specs/fixtures'
import { eventsOfType, parseChatStream } from '@/specs/fixtures/ai-stream-events'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import { activeDialect } from '@/specs/fixtures/default-database'
import { waitForIslandReady } from '@/specs/fixtures/island'
import {
  PASSKEY_SERVER_ENV,
  listedPasskeys,
  passkeyPages,
  registerPasskeyFromAccountPage,
  signInWithPasskey,
} from '@/specs/fixtures/passkeys'
import { CLOUD_PROVIDER_ID, platformSsoEnv, startStandInCloud } from '@/specs/fixtures/platform-sso'
import { addVirtualAuthenticator, type VirtualAuthenticator } from '@/specs/fixtures/webauthn'
import { lit, sqlFor } from '@/specs/helpers/account-erasure'
import {
  makePersonFolder,
  removePersonFolders,
  serverFolderEnv,
} from '../../automations/actions/computer/computer-folders'
import type { AiTestHelper } from '@/specs/fixtures/ai'
import type { APIRequestContext, APIResponse, Browser, Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the admin passkey requirement
 *
 * Source story: docs/user-stories/as-developer/authentication/passkeys.md (US-AUTH-PASSKEYS-002)
 * Schema: src/domain/models/app/auth/passkeys.ts (`auth.passkeys.requireForAdmin`)
 *
 * Two doors stand for "the admin plane": the admin API (`list-users`) and the
 * console route (`/_admin`). Both must answer 404 to an admin password session
 * and open after a passkey sign-in — one door alone could be guarded by
 * accident. A member's password session is the control that the requirement is
 * scoped to admins.
 */

const OPERATOR = {
  email: 'adele.robert@acme.example',
  password: 'Mimosa-Rive-63!',
  name: 'Adèle Robert',
} as const

const guardedApp = {
  name: 'acme-back-office',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    passkeys: { requireForAdmin: true },
    groups: [{ name: 'marketing' }],
  },
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      permissions: { read: 'authenticated' },
    },
  ],
  pages: passkeyPages,
} as const

/** Status of both admin-plane doors for the page's session. */
const adminPlaneStatuses = async (page: Page): Promise<readonly number[]> => {
  const api = await page.request.get('/api/auth/admin/list-users')
  const console = await page.request.get('/_admin')
  return [api.status(), console.status()]
}

/** -001: the admin's password session is held at the door but can register. */
const expectPasswordAdminHeldButCanRegister = async (page: Page): Promise<void> => {
  expect(await adminPlaneStatuses(page)).toEqual([404, 404])
  await registerPasskeyFromAccountPage(page)
  expect(await listedPasskeys(page)).toHaveLength(1)
}

/** -002: after a passkey sign-in, both doors open. */
const expectPasskeyAdminAdmitted = async (page: Page): Promise<void> => {
  await page.context().clearCookies()
  await signInWithPasskey(page)
  expect(await adminPlaneStatuses(page)).toEqual([200, 200])
}

/** A colleague of the operator, a plain member, for the doors that act on an account. */
const MEMBER = {
  email: 'yanis.morel@acme.example',
  password: 'Tilleul-Gare-29!',
  name: 'Yanis Morel',
} as const

/**
 * The operator signed in with her password, holding a registered passkey she
 * has not used to sign in: the state in which every admin door must answer 404.
 */
const passwordOperatorWithPasskey = async (
  page: Page,
  signIn: (input: { email: string; password: string }) => Promise<unknown>
): Promise<VirtualAuthenticator> => {
  await signIn({ email: OPERATOR.email, password: OPERATOR.password })
  const device = await addVirtualAuthenticator(page)
  await registerPasskeyFromAccountPage(page)
  expect(await adminPlaneStatuses(page)).toEqual([404, 404])
  return device
}

/** The same operator, signed in again with her passkey: every admin door opens. */
const passkeyOperator = async (page: Page): Promise<void> => {
  await page.context().clearCookies()
  await signInWithPasskey(page)
  expect(await adminPlaneStatuses(page)).toEqual([200, 200])
}

/** The operator's two sessions on one boot, each put back by its cookies. */
interface OperatorSessions {
  /** The session her password opened. */
  readonly password: () => Promise<void>
  /** The session her passkey opened. */
  readonly passkey: () => Promise<void>
}

/**
 * Both sessions of the operator on a freshly booted app. Her passkey is kept on
 * a device of its own, taken away once she has signed in with it: the next app
 * of the test starts with no passkey of this one.
 */
const operatorSessions = async (
  page: Page,
  signIn: (input: { email: string; password: string }) => Promise<unknown>
): Promise<OperatorSessions> => {
  const context = page.context()
  const putBack = (cookies: Awaited<ReturnType<typeof context.cookies>>) => async () => {
    await context.clearCookies()
    await context.addCookies(cookies)
  }
  await context.clearCookies()
  const device = await passwordOperatorWithPasskey(page, signIn)
  const password = await context.cookies()
  await passkeyOperator(page)
  const passkey = await context.cookies()
  await device.remove()
  return { password: putBack(password), passkey: putBack(passkey) }
}

/** The role stored on an account, read from the database. */
const storedRole = async (
  executeQuery: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }>,
  email: string
): Promise<unknown> => {
  const result = await executeQuery(
    `SELECT role FROM ${sqlFor(activeDialect()).auth('user')} WHERE email = ${lit(email)}`
  )
  return (result.rows[0] as { role?: unknown } | undefined)?.role
}

/** The accounts opened at an address: one, or none. */
const accountsAt = (executeQuery: RunQuery, email: string) =>
  executeQuery(`SELECT id FROM ${sqlFor(activeDialect()).auth('user')} WHERE email = ${lit(email)}`)

/** The accounts linked to the Cloud, whoever holds them. */
const cloudLinks = async (executeQuery: RunQuery) =>
  (
    await executeQuery(
      `SELECT id FROM ${sqlFor(activeDialect()).auth('account')} WHERE provider_id = ${lit(CLOUD_PROVIDER_ID)}`
    )
  ).rows

/** The group every spec of this file declares, which the operator is not in. */
const MARKETING = 'marketing'

/** The id of a group, read from the list every signed-in account may read. */
const groupId = async (page: Page, name: string): Promise<string | undefined> => {
  const listed = await page.request.get('/api/auth/organization/list-teams')
  expect(listed.status()).toBe(200)
  const { teams } = (await listed.json()) as {
    readonly teams: ReadonlyArray<{ readonly id: string; readonly name: string }>
  }
  return teams.find((team) => team.name === name)?.id
}

/** The organisation and group routes an administrator manages with, called by the page's session. */
const managementAnswers = async (page: Page, memberId: string) => {
  const teamId = await groupId(page, MARKETING)
  expect(teamId).toBeTruthy()
  const post = (path: string, data: Record<string, unknown>) =>
    page.request.post(`/api/auth/organization/${path}`, { data })
  return {
    created: await post('create-team', { name: 'campaigns' }),
    joined: await post('add-team-member', { teamId, userId: memberId }),
    members: await page.request.get('/api/auth/organization/list-members'),
    roster: await page.request.get(`/api/auth/organization/list-team-members?teamId=${teamId}`),
  }
}

/** -008: held with her password, she reads the groups and manages none of them. */
const expectGroupsHeld = async (page: Page, memberId: string): Promise<void> => {
  const held = await managementAnswers(page, memberId)
  expect(held.created.status()).toBe(404)
  expect(held.joined.status()).toBe(404)
  expect(held.members.status()).toBe(404)
  expect(await held.members.text()).not.toContain(MEMBER.email)
  expect(held.roster.ok()).toBe(false)
  expect(await groupId(page, 'campaigns')).toBeUndefined()
}

/** -008: signed in with her passkey, she manages the groups and reads who is in them. */
const expectGroupsManaged = async (page: Page, memberId: string): Promise<void> => {
  const admitted = await managementAnswers(page, memberId)
  expect(admitted.created.status()).toBe(200)
  expect(admitted.joined.status()).toBe(200)
  expect(admitted.members.status()).toBe(200)
  expect(await admitted.members.text()).toContain(MEMBER.email)
  expect(admitted.roster.status()).toBe(200)
  expect(await admitted.roster.text()).toContain(memberId)
  expect(await groupId(page, 'campaigns')).toBeTruthy()
}

type Query = (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }>

/**
 * The back office with every administration door that has an address of its
 * own (-015 … -021): record grants over `clients`, a webhook on `orders`,
 * two-step sign-in, a per-person connection, and analytics.
 */
const doorsApp = (webhookUrl: string, passkeys: true | { readonly requireForAdmin: true }) =>
  ({
    ...guardedApp,
    auth: {
      ...guardedApp.auth,
      passkeys,
      apiKeys: true,
      twoFactor: true,
      roles: [
        { name: 'client-reader', level: 15 },
        { name: 'client-editor', level: 20 },
      ],
      scopeTables: ['clients'],
    },
    analytics: true,
    tables: [
      ...guardedApp.tables,
      { id: 2, name: 'clients', fields: [{ id: 1, name: 'name', type: 'single-line-text' }] },
      {
        id: 3,
        name: 'orders',
        fields: [{ id: 1, name: 'customer', type: 'single-line-text' }],
        webhooks: [{ name: 'notify-fulfillment', url: webhookUrl, events: ['create'] }],
      },
    ],
    connections: [
      {
        name: 'crm',
        type: 'oauth2',
        props: {
          clientId: 'client-id',
          clientSecret: 'client-secret',
          authorizationUrl: 'https://provider.acme.example/authorize',
          tokenUrl: 'https://provider.acme.example/token',
          scopes: ['read'],
          redirectUri: 'https://app.acme.example/api/connections/crm/callback',
          scope: 'user',
        },
      },
    ],
  }) as const

const GUARDED = { requireForAdmin: true } as const

type RunQuery = Query

const GRANTS = '/api/tables/user_access/records'
const WEBHOOK = '/api/tables/orders/webhooks/notify-fulfillment'
const UNLOCK = '/api/auth/two-factor/unlock'
const ROSTER = '/api/connections/crm/users'
const SPLIT = '/api/analytics/targets'

/** The caller files a client with the records API, as the app's tables allow her, and reads its id. */
const fileClient = async (page: Page, name: string): Promise<string> => {
  const filed = await page.request.post('/api/tables/clients/records', {
    data: { fields: { name } },
  })
  expect(filed.status()).toBe(201)
  return String(((await filed.json()) as { id: string | number }).id)
}

/** A grant of one client to `userId`, under `role`. */
const grantOf = (userId: string, clientId: string, role: string) => ({
  data: { fields: { user_id: userId, table_slug: 'clients', record_ids: [clientId], role } },
})

/** The role of every stored grant. */
const storedGrantRoles = async (executeQuery: RunQuery): Promise<readonly unknown[]> =>
  (await executeQuery(`SELECT role FROM ${sqlFor(activeDialect()).sys('user_access')}`)).rows.map(
    (row) => (row as { role: unknown }).role
  )

/** The ids of the logged deliveries, oldest first, once there are at least `count`. */
const loggedDeliveries = async (executeQuery: RunQuery, count: number) => {
  const read = async () =>
    (await executeQuery('SELECT id FROM _webhook_deliveries ORDER BY id')).rows.map((row) =>
      String((row as { id: unknown }).id)
    )
  await expect.poll(async () => (await read()).length).toBeGreaterThanOrEqual(count)
  return read()
}

/** The caller files an order, which its table lets her do, and its delivery is logged. */
const fileDeliveredOrder = async (page: Page, executeQuery: RunQuery): Promise<string> => {
  const filed = await page.request.post('/api/tables/orders/records', {
    data: { fields: { customer: 'Boulangerie Ferrand' } },
  })
  expect(filed.status()).toBe(201)
  return (await loggedDeliveries(executeQuery, 1))[0]!
}

/** The status each webhook management route answers. */
const webhookStatuses = async (request: APIRequestContext, deliveryId: string) => {
  const delivery = `${WEBHOOK}/deliveries/${deliveryId}`
  return {
    list: (await request.get('/api/tables/orders/webhooks')).status(),
    log: (await request.get(`${WEBHOOK}/deliveries`)).status(),
    delivery: (await request.get(delivery)).status(),
    retry: (await request.post(`${delivery}/retry`)).status(),
    test: (await request.post(`${WEBHOOK}/test`)).status(),
  }
}

const EVERY_WEBHOOK_ROUTE = (status: number) => ({
  list: status,
  log: status,
  delivery: status,
  retry: status,
  test: status,
})

/** `userId` holds a second step that ten wrong codes have locked. */
const lockSecondStep = async (executeQuery: RunQuery, userId: string): Promise<void> => {
  const engine = activeDialect()
  // SQLite keeps an engine date as a number of milliseconds
  const inFifteenMinutes =
    engine === 'sqlite' ? String(Date.now() + 15 * 60_000) : `now() + interval '15 minutes'`
  await executeQuery(
    `INSERT INTO ${sqlFor(engine).auth('two_factor')} (id, secret, backup_codes, user_id, verified, failed_verification_count, locked_until)
     VALUES (${lit(`second-step-${userId}`)}, 'stored-secret', 'stored-codes', ${lit(userId)}, true, 10, ${inFifteenMinutes})`
  )
}

/** How many wrong codes the second step of `userId` still counts. */
const wrongCodesOf = async (executeQuery: RunQuery, userId: string): Promise<number> => {
  const row = await executeQuery(
    `SELECT failed_verification_count AS n FROM ${sqlFor(activeDialect()).auth('two_factor')} WHERE user_id = ${lit(userId)}`
  )
  return Number((row.rows[0] as { n: number | string }).n)
}

/** A client that sends an API key of the signed-in person, and no session cookie. */
const keyClient = async (page: Page): Promise<APIRequestContext> => {
  const minted = await page.request.post('/api/auth/api-key/create', {
    data: { name: 'nightly script' },
  })
  expect(minted.status()).toBe(200)
  const { key } = (await minted.json()) as { readonly key: string }
  return playwrightRequest.newContext({
    baseURL: new URL(minted.url()).origin,
    extraHTTPHeaders: { 'x-api-key': key },
  })
}

/** What the grants, the unlock, the roster and the split answer `request`. */
const adminDoorStatuses = async (request: APIRequestContext, lockedUserId: string) => ({
  grants: (await request.get(GRANTS)).status(),
  roster: (await request.get(ROSTER)).status(),
  split: (await request.get(SPLIT)).status(),
  unlock: (await request.post(UNLOCK, { data: { userId: lockedUserId } })).status(),
})

/**
 * The back office as its administrator runs it (-024 … -031, -051, -052): an agent only
 * automations run, whose writes wait for a person; an agent with knowledge; a
 * month-end close started by hand and a purchase that waits for an
 * administrator; a survey still in draft beside a published contact form;
 * invite links; and the pages that draw the people and one client's sheet.
 */
const operationsApp = (passkeys: true | { readonly requireForAdmin: true }) =>
  ({
    ...guardedApp,
    version: '3.2.0',
    auth: {
      ...guardedApp.auth,
      passkeys,
      apiKeys: true,
      roles: [{ name: 'manager', level: 60 }],
      scopeTables: ['clients'],
      inviteLinks: { roles: ['member'], creators: ['admin', 'manager'] },
    },
    tables: [
      ...guardedApp.tables,
      {
        id: 2,
        name: 'clients',
        fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
        permissions: { read: 'authenticated', create: 'authenticated', update: 'authenticated' },
      },
      {
        id: 3,
        name: 'reminders',
        fields: [{ id: 1, name: 'invoice', type: 'single-line-text' }],
      },
    ],
    agents: [
      {
        name: 'dunning-runner',
        role: 'member',
        systemPrompt: 'You draft a payment reminder for each overdue invoice.',
        tools: { tables: ['reminders'], actions: ['record.create'] },
        permissions: { type: 'agent', trigger: 'none' },
        approval: { mode: 'selective', required: ['record.create'], timeout: 3600 },
      },
      {
        name: 'helper',
        role: 'member',
        systemPrompt: 'You answer questions about the office.',
        knowledge: { tables: [] },
      },
    ],
    automations: [
      {
        name: 'nightly-dunning',
        trigger: { type: 'webhook', method: 'POST' },
        actions: [
          {
            name: 'draft',
            type: 'ai',
            operator: 'agent',
            props: {
              agent: 'dunning-runner',
              task: 'Draft the payment reminder for invoice {{trigger.data.invoice}}',
              maxSteps: 3,
            },
          },
          respondWithStepOutput('{{steps.draft}}'),
        ],
      },
      {
        name: 'close-month',
        trigger: {
          type: 'manual',
          label: 'Close the month',
          requiredRole: 'member',
          inputSchema: { month: { type: 'string', required: true } },
        },
        actions: [
          {
            name: 'report',
            type: 'record',
            operator: 'create',
            props: { table: 'reminders', data: { invoice: '{{trigger.data.month}}' } },
          },
        ],
      },
      {
        name: 'order-supplies',
        trigger: {
          type: 'manual',
          label: 'Order supplies',
          requiredRole: 'member',
          inputSchema: { item: { type: 'string', required: true } },
        },
        actions: [
          {
            name: 'askOffice',
            type: 'approval',
            operator: 'request',
            props: {
              approvers: 'all-admins',
              message: 'Order {{trigger.data.item}}?',
              timeout: '72h',
              onTimeout: 'reject',
            },
          },
        ],
      },
      {
        name: 'send-later',
        trigger: { type: 'manual', label: 'Send later', requiredRole: 'member' },
        actions: [
          { name: 'pause', type: 'delay', operator: 'wait', props: { duration: '2d' } },
          {
            name: 'send',
            type: 'record',
            operator: 'create',
            props: { table: 'reminders', data: { invoice: 'sent later' } },
          },
        ],
      },
    ],
    forms: [
      {
        id: 1,
        name: 'autumn-survey',
        title: 'Autumn survey',
        path: '/autumn',
        submitTo: { table: 'clients' },
        availability: { draft: true },
        fields: [{ kind: 'table-field', column: 'name', required: true }],
      },
      {
        id: 2,
        name: 'contact',
        title: 'Contact us',
        path: '/contact',
        submitTo: { table: 'clients' },
        fields: [{ kind: 'table-field', column: 'name', required: true }],
      },
    ],
    pages: [
      ...passkeyPages,
      {
        name: 'people',
        path: '/people',
        meta: { lang: 'en-US', title: 'People', description: 'Who works here' },
        components: [
          { type: 'text', element: 'h1', content: 'People' },
          {
            type: 'table',
            props: { 'aria-label': 'Members' },
            dataSource: { auth: 'members' },
            columns: [{ field: 'name', label: 'Name' }],
          },
          {
            type: 'table',
            props: { 'aria-label': 'My sessions' },
            dataSource: { auth: 'sessions' },
            columns: [{ field: 'createdAt', label: 'Opened' }],
          },
        ],
      },
      {
        name: 'clients',
        path: '/clients',
        meta: { lang: 'en-US', title: 'Clients', description: 'Our clients' },
        components: [
          { type: 'text', element: 'h1', content: 'Clients' },
          { type: 'sheet', id: 'client-sheet', dataSource: { table: 'clients' } },
        ],
      },
    ],
  }) as const

const AGENT_APPROVALS = '/api/agents/dunning-runner/approvals'
const REFERENCES = ['/api/openapi.json', '/api/auth/openapi.json', '/api/scalar'] as const
const INVITE_LINKS = '/api/auth/invite-links'

/** The caller starts one automation by hand; answers the run it opened. */
const startByHand = async (
  request: APIRequestContext,
  automation: string,
  input: Readonly<Record<string, string>> = {}
): Promise<string> => {
  const started = await request.post(`/api/automations/${automation}/trigger`, { data: input })
  expect([200, 202], automation).toContain(started.status())
  return ((await started.json()) as { readonly id: string }).id
}

/** The ids of the runs the run list answers `request`. */
const listedRuns = async (request: APIRequestContext): Promise<readonly string[]> => {
  const listed = await request.get('/api/automations/runs')
  expect(listed.status()).toBe(200)
  const { runs } = (await listed.json()) as {
    readonly runs: ReadonlyArray<{ readonly id: string }>
  }
  return runs.map((run) => run.id)
}

/** What reading, replaying and cancelling one run answers `request`. */
const runStatuses = async (request: APIRequestContext, runId: string) => ({
  read: (await request.get(`/api/automations/runs/${runId}`)).status(),
  replay: (await request.post(`/api/automations/runs/${runId}/replay`)).status(),
  cancel: (await request.post(`/api/automations/runs/${runId}/cancel`)).status(),
})

const statusOfRun = async (executeQuery: RunQuery, runId: string): Promise<unknown> =>
  (
    (
      await executeQuery(
        `SELECT status FROM ${sqlFor(activeDialect()).sys('automation_runs')} WHERE id = ${lit(runId)}`
      )
    ).rows[0] as { readonly status: unknown }
  ).status

/** The status each address of the API reference answers. */
const referenceStatuses = async (request: APIRequestContext): Promise<readonly number[]> => [
  (await request.get(REFERENCES[0])).status(),
  (await request.get(REFERENCES[1])).status(),
  (await request.get(REFERENCES[2])).status(),
]

/** An invite link the caller makes, which must succeed. */
const makeInviteLink = async (request: APIRequestContext): Promise<string> => {
  const made = await request.post(INVITE_LINKS, { data: { role: 'member' } })
  expect(made.status(), await made.text()).toBe(201)
  return ((await made.json()) as { readonly link: { readonly id: string } }).link.id
}

/** The ids of the invite links the caller is shown. */
const shownInviteLinks = async (request: APIRequestContext): Promise<readonly string[]> => {
  const listed = await request.get(INVITE_LINKS)
  expect(listed.status()).toBe(200)
  return ((await listed.json()) as { readonly items: ReadonlyArray<{ readonly id: string }> }).items
    .map((link) => link.id)
    .toSorted()
}

/** What `/api/health` answers `request`: the plain check, then the database probe. */
const healthAnswers = async (request: APIRequestContext) => {
  const plain = await request.get('/api/health')
  const probe = await request.get('/api/health?probe=db')
  return {
    plain: { status: plain.status(), body: await plain.json() },
    probe: { status: probe.status(), body: await probe.json() },
  }
}

/** What a caller who is told no detail reads of the server's health. */
const SHORT_HEALTH = {
  plain: { status: 200, body: { status: 'ok', version: '3.2.0' } },
  probe: { status: 200, body: { status: 'ok', version: '3.2.0', checks: { db: 'ok' } } },
}

/** The nightly run asks for a reminder, which waits for a person; answers the request's id. */
const holdReminder = async (
  page: Page,
  ai: AiTestHelper,
  executeQuery: RunQuery,
  invoice: string
): Promise<string> => {
  await ai.seedToolCallResponse(
    `invoice ${invoice}`,
    [{ name: 'record.create', arguments: { table: 'reminders', fields: { invoice } } }],
    { once: true }
  )
  const run = await page.request.post('/api/automations/nightly-dunning/webhook', {
    data: { invoice },
  })
  expect(run.status()).toBe(200)
  const held = await executeQuery(
    `SELECT id FROM ${sqlFor(activeDialect()).sys('automation_approval_requests')} WHERE status = 'pending'`
  )
  expect(held.rows).toHaveLength(1)
  return String((held.rows[0] as { readonly id: unknown }).id)
}

/** The back office with invite links whose makers the app does not name (-033). */
const inviteLinksApp = (passkeys: true | { readonly requireForAdmin: true }) =>
  ({
    ...guardedApp,
    auth: {
      ...guardedApp.auth,
      passkeys,
      apiKeys: true,
      inviteLinks: { roles: ['member'] },
    },
  }) as const

/**
 * The back office with a client desk people chat with (-034). In a chat, an
 * email it writes waits for somebody else's approval, and a client it files
 * for the approval of whoever asked.
 */
const clientDeskApp = (passkeys: true | { readonly requireForAdmin: true }) =>
  ({
    ...guardedApp,
    auth: { ...guardedApp.auth, passkeys, apiKeys: true },
    tables: [
      ...guardedApp.tables,
      {
        id: 2,
        name: 'clients',
        fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
        permissions: { read: 'authenticated', create: 'authenticated' },
      },
    ],
    agents: [
      {
        name: 'client-desk',
        role: 'member',
        systemPrompt: 'You answer clients and keep their list up to date.',
        tools: { tables: ['clients'], actions: ['email.send', 'record.create'] },
        approval: { mode: 'selective', required: ['record.create'], timeout: 3600 },
      },
    ],
    pages: [
      ...passkeyPages,
      {
        name: 'desk',
        path: '/desk',
        meta: { lang: 'en-US', title: 'Client desk', description: 'Ask the client desk' },
        components: [
          { type: 'text', element: 'h1', content: 'Client desk' },
          { type: 'ai-chat', agent: 'client-desk', placeholder: 'Ask the client desk…' },
        ],
      },
    ],
  }) as const

const DESK_APPROVALS = '/api/agents/client-desk/approvals'

/** The client desk answers a message holding `cue` with an email to `to`. */
const seedEmail = (ai: AiTestHelper, cue: string, to: string): Promise<void> =>
  ai.seedToolCallResponse(
    cue,
    [
      {
        name: 'email.send',
        arguments: { to, subject: 'Your quote Q-2026-118', text: 'Four days, 4,800 EUR.' },
      },
    ],
    { once: true }
  )

/** The caller asks the client desk in her own chat; answers the id of the call it holds. */
const askClientDesk = async (request: APIRequestContext, message: string): Promise<string> => {
  const answered = await request.post('/api/ai/chat/stream', {
    data: { message, agent: 'client-desk', sessionId: crypto.randomUUID() },
  })
  expect(answered.status()).toBe(200)
  const [held] = eventsOfType(parseChatStream(await answered.text()), 'tool_result')
  expect(held).toMatchObject({ outcome: 'pending-approval' })
  return String(held?.['approvalId'])
}

/**
 * The ids of the client desk's waiting requests the caller is shown. The specs of one worker share
 * the server's memory: for an administrator with a passkey, shown every request, the list may also
 * hold some asked in the apps they started before this one.
 */
const shownRequests = async (request: APIRequestContext): Promise<readonly string[]> => {
  const listed = await request.get(`${DESK_APPROVALS}?status=pending`)
  expect(listed.status()).toBe(200)
  const { approvals } = (await listed.json()) as {
    readonly approvals: ReadonlyArray<{ readonly id: string }>
  }
  return approvals.map((approval) => approval.id).toSorted()
}

/** Ask the client desk on its page; answers the line of the call it holds. */
const askOnDeskPage = async (page: Page, message: string): Promise<Locator> => {
  await page.goto('/desk')
  await waitForIslandReady(page, '[data-island="ai-chat"]')
  await page.getByTestId('chat-input').fill(message)
  await page.getByTestId('chat-input').press('Enter')
  const line = page.getByTestId('chat-tool')
  await expect(line).toHaveAttribute('data-tool-state', 'pending-approval')
  return line
}

/** A second colleague of the operator, a plain member too (-036, -038). */
const COLLEAGUE = {
  email: 'nora.petit@acme.example',
  password: 'Cerise-Quai-81!',
  name: 'Nora Petit',
} as const

/** The task the button of -039 files a second time. */
const LEASE_TASK = 'Renew the office lease'

/** The question the draft form of -039 asks. */
const EXIT_QUESTION = 'Why are you leaving us?'

/** An automation anybody starts by hand, whose run waits for `props.approvers`. */
const waitingAutomation = (
  name: string,
  props: { readonly approvers: 'all-admins' | readonly string[]; readonly require?: 'all' }
) =>
  ({
    name,
    trigger: { type: 'manual', label: name, requiredRole: 'member' },
    actions: [
      {
        name: 'ask',
        type: 'approval',
        operator: 'request',
        props: { ...props, message: 'Do you agree?', timeout: '72h', onTimeout: 'reject' },
      },
    ],
  }) as const

/**
 * The back office where people ask for a role (-035), and where three automations
 * wait for people (-036): one for a named colleague, one for the administrators,
 * one for the two members of a committee.
 */
const decisionsApp = (passkeys: true | { readonly requireForAdmin: true }) =>
  ({
    ...guardedApp,
    auth: {
      ...guardedApp.auth,
      passkeys,
      apiKeys: true,
      roles: [{ name: 'editor', level: 30 }],
      accessRequests: { roles: ['editor'] },
    },
    automations: [
      waitingAutomation('board-decision', { approvers: [COLLEAGUE.email] }),
      waitingAutomation('order-supplies', { approvers: 'all-admins' }),
      waitingAutomation('committee-vote', {
        approvers: [COLLEAGUE.email, MEMBER.email],
        require: 'all',
      }),
    ],
  }) as const

const ACCESS_REQUESTS = '/api/auth/access-requests'

/** The caller asks to be an editor; answers the id of her request. */
const askToEdit = async (request: APIRequestContext, note: string): Promise<string> => {
  const asked = await request.post(ACCESS_REQUESTS, {
    data: { kind: 'role', role: 'editor', note },
  })
  expect(asked.status(), await asked.text()).toBe(202)
  return ((await asked.json()) as { readonly id: string }).id
}

/** The ids of the access requests the caller is shown. */
const shownAccessRequests = async (request: APIRequestContext): Promise<readonly string[]> => {
  const listed = await request.get(ACCESS_REQUESTS)
  expect(listed.status()).toBe(200)
  return (
    (await listed.json()) as { readonly items: ReadonlyArray<{ readonly id: string }> }
  ).items.map((item) => item.id)
}

/** The automations whose approval requests the caller is shown. */
const shownAutomationApprovals = async (request: APIRequestContext): Promise<readonly string[]> => {
  const listed = await request.get('/api/automations/approvals')
  expect(listed.status()).toBe(200)
  const { approvals } = (await listed.json()) as {
    readonly approvals: ReadonlyArray<{ readonly automationName: string }>
  }
  return approvals.map((approval) => approval.automationName).toSorted()
}

/** The address a paused run's approval request is answered at. */
const approvalAddress = async (executeQuery: RunQuery, runId: string): Promise<string> => {
  const asked = await executeQuery(
    `SELECT id FROM ${sqlFor(activeDialect()).sys('automation_approval_requests')} WHERE run_id = ${lit(runId)}`
  )
  return `/api/automations/runs/${runId}/approvals/${String((asked.rows[0] as { readonly id: unknown }).id)}`
}

/** A page of one's own passkeys: each with a button that removes it, and one that adds another. */
const keysPage = {
  name: 'keys',
  path: '/keys',
  meta: { lang: 'en-US', title: 'Your passkeys', description: 'The passkeys of your account' },
  components: [
    { type: 'text', element: 'h1', content: 'Your passkeys' },
    {
      type: 'table',
      props: { 'aria-label': 'Passkeys' },
      dataSource: { auth: 'passkeys' },
      columns: [
        { field: 'createdAt', label: 'Added' },
        {
          type: 'actions',
          actions: [
            {
              label: 'Remove',
              action: { type: 'auth', method: 'removePasskey', target: '$record.id' },
            },
          ],
        },
      ],
    },
    {
      type: 'form',
      props: { id: 'add-another-passkey' },
      action: { type: 'auth', method: 'registerPasskey' },
    },
  ],
} as const

/** The back office with the page of one's own passkeys (-037). */
const keysApp = (passkeys: true | { readonly requireForAdmin: true }) =>
  ({
    ...guardedApp,
    auth: { ...guardedApp.auth, passkeys, apiKeys: true },
    pages: [...passkeyPages, keysPage],
  }) as const

const REGISTER_OPTIONS = '/api/auth/passkey/generate-register-options'

/** The device of the page saves a passkey the server has not been told of; answers what it saved. */
const startRegistration = (page: Page): Promise<unknown> =>
  page.evaluate(async (address) => {
    const options = (await (await fetch(address)).json()) as PublicKeyCredentialCreationOptionsJSON
    const saved = await navigator.credentials.create({
      publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options),
    })
    return (saved as PublicKeyCredential).toJSON()
  }, REGISTER_OPTIONS)

/** The server is told of the passkey the page's device saved. */
const finishRegistration = (page: Page, saved: unknown): Promise<APIResponse> =>
  page.request.post('/api/auth/passkey/verify-registration', {
    headers: { origin: new URL(page.url()).origin },
    data: { response: saved },
  })

const removePasskey = (request: APIRequestContext, id: string): Promise<APIResponse> =>
  request.post('/api/auth/passkey/delete-passkey', { data: { id } })

/** The answer says that a passkey session is needed, and what to do. */
const expectPasskeyAsked = async (answer: APIResponse): Promise<void> => {
  // 403 OK: it is her own account, so there is no secret to keep from her
  expect(answer.status()).toBe(403)
  expect(await answer.json()).toMatchObject({
    code: 'PASSKEY_SESSION_REQUIRED',
    message: expect.stringMatching(/sign in with your passkey/i),
  })
}

/** A second browser on the app, where the operator signs in with her password. */
const otherBrowserOfOperator = async (browser: Browser, page: Page): Promise<Page> => {
  const baseURL = new URL(page.url()).origin
  const context = await browser.newContext({ baseURL })
  const signedIn = await context.request.post('/api/auth/sign-in/email', {
    headers: { origin: baseURL },
    data: { email: OPERATOR.email, password: OPERATOR.password },
  })
  expect(signedIn.status()).toBe(200)
  const other = await context.newPage()
  await other.goto('/account')
  return other
}

/**
 * The back office where the client desk files clients, a report runs every night
 * and each client is assigned to people (-038).
 */
const everydayApp = (passkeys: true | { readonly requireForAdmin: true }) => {
  const desk = clientDeskApp(passkeys)
  return {
    ...desk,
    auth: {
      ...desk.auth,
      roles: [{ name: 'client-reader', level: 15 }],
      scopeTables: ['clients'],
    },
    tables: [
      ...desk.tables,
      {
        id: 3,
        name: 'tasks',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'owner', type: 'user' },
        ],
        permissions: { read: 'authenticated', create: 'authenticated', update: 'authenticated' },
      },
    ],
    automations: [
      {
        name: 'nightly-report',
        trigger: { type: 'cron', expression: '0 3 * * *' },
        actions: [
          {
            name: 'file',
            type: 'record',
            operator: 'create',
            props: { table: 'tasks', data: { title: 'Read the nightly report' } },
          },
        ],
      },
    ],
  } as const
}

/** The caller registers an application people would sign in to with their account here. */
const registerApplication = (request: APIRequestContext, name: string): Promise<APIResponse> =>
  request.post('/api/auth/oauth2/register', {
    data: {
      client_name: name,
      redirect_uris: ['http://localhost:33418/callback'],
      application_type: 'native',
      token_endpoint_auth_method: 'none',
    },
  })

/** The names of the applications registered with the app. */
const registeredApplications = async (executeQuery: RunQuery): Promise<readonly unknown[]> =>
  (
    await executeQuery(
      `SELECT name FROM ${sqlFor(activeDialect()).auth('oauth_client')} ORDER BY name`
    )
  ).rows.map((row) => (row as { readonly name: unknown }).name)

/** The activity feed as the caller reads it: its text, and the calls of agents people decided. */
const readFeed = async (request: APIRequestContext) => {
  const answered = await request.get('/api/activity')
  expect(answered.status()).toBe(200)
  const text = await answered.text()
  const { entries } = JSON.parse(text) as {
    readonly entries: ReadonlyArray<{ readonly approvalId?: string }>
  }
  return { text, decided: entries.flatMap((entry) => entry.approvalId ?? []) }
}

/** The people the directory lists to the caller, by name. */
const listedPeople = async (request: APIRequestContext): Promise<readonly string[]> => {
  const listed = await request.get('/api/users/directory')
  expect(listed.status()).toBe(200)
  const { users } = (await listed.json()) as {
    readonly users: ReadonlyArray<{ readonly name: string }>
  }
  return users.map((person) => person.name).toSorted()
}

const START_REPORT = '/api/automations/nightly-report/trigger'

/**
 * The back office whose tasks belong to people (-039): one automation reads
 * them back with their owners, from a page's button; a button on each task
 * files a second one under a title that is taken; and an inbox draws a form's
 * answers.
 */
const answersApp = (passkeys: true | { readonly requireForAdmin: true }) =>
  ({
    ...guardedApp,
    auth: { ...guardedApp.auth, passkeys, apiKeys: true },
    tables: [
      ...guardedApp.tables,
      {
        id: 2,
        name: 'tasks',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text', unique: true },
          { id: 2, name: 'owner', type: 'user' },
          {
            id: 3,
            name: 'escalate',
            type: 'button',
            label: 'Escalate',
            action: 'automation',
            automation: 'escalate-task',
          },
        ],
        permissions: { read: 'authenticated', create: 'authenticated', update: 'authenticated' },
      },
    ],
    automations: [
      {
        name: 'read-tasks',
        trigger: { type: 'manual', label: 'Read the tasks', requiredRole: 'member' },
        actions: [{ name: 'found', type: 'record', operator: 'list', props: { table: 'tasks' } }],
      },
      {
        name: 'escalate-task',
        trigger: { type: 'manual', label: 'Escalate', requiredRole: 'member' },
        actions: [
          {
            name: 'file',
            type: 'record',
            operator: 'create',
            props: { table: 'tasks', data: { title: LEASE_TASK } },
          },
        ],
      },
    ],
    forms: [
      {
        id: 1,
        name: 'exit-interview',
        title: 'Exit interview',
        path: '/exit-interview',
        submitTo: { table: 'notes' },
        availability: { draft: true },
        fields: [{ kind: 'table-field', column: 'title', required: true, label: EXIT_QUESTION }],
      },
    ],
    pages: [
      ...passkeyPages,
      {
        name: 'tasks',
        path: '/tasks',
        meta: { lang: 'en-US', title: 'Tasks', description: 'What is left to do' },
        components: [
          { type: 'text', element: 'h1', content: 'Tasks' },
          {
            type: 'button',
            content: 'Read the tasks',
            action: { type: 'automation', name: 'read-tasks', await: true },
          },
        ],
      },
      {
        name: 'inbox',
        path: '/inbox/:form',
        meta: { lang: 'en-US', title: 'Inbox', description: 'What people answered' },
        components: [
          { type: 'text', element: 'h1', content: 'Inbox' },
          {
            type: 'table',
            dataSource: {
              system: {
                endpoint: '/api/admin/forms/:form/submissions',
                param: 'form',
                totalKey: 'total',
                query: { reveal: 'true' },
              },
            },
            columnsFrom: { form: '$param.form' },
            columns: [{ field: 'status', label: 'Status' }],
          },
        ],
      },
    ],
  }) as const

/** The caller presses the page's button that reads the tasks, naming this press. */
const readTasks = (request: APIRequestContext, press: string): Promise<APIResponse> =>
  request.post('/api/automations/read-tasks/form-action', {
    headers: { 'Idempotency-Key': press },
    data: { inputData: {} },
  })

/** The caller presses the button of one task, whose run fails; answers the error she is told. */
const escalate = async (request: APIRequestContext, taskId: string): Promise<unknown> => {
  const pressed = await request.post(`/api/tables/tasks/records/${taskId}/buttons/escalate`, {
    data: {},
  })
  expect(pressed.status()).toBe(200)
  const { status, error } = (await pressed.json()) as { readonly status: string; error?: unknown }
  expect(status).toBe('failed')
  return error
}

/** The caller files the task `ownerId` owns; answers its id. */
const fileTask = async (page: Page, ownerId: string): Promise<string> => {
  const filed = await page.request.post('/api/tables/tasks/records', {
    data: { fields: { title: LEASE_TASK, owner: ownerId } },
  })
  expect(filed.status(), await filed.text()).toBe(201)
  return String(((await filed.json()) as { readonly id: string | number }).id)
}

/** The account id of the page's session. */
const signedInId = async (page: Page): Promise<string> =>
  (
    (await (await page.request.get('/api/auth/get-session')).json()) as {
      readonly user: { readonly id: string }
    }
  ).user.id

/** -037: a password session that holds a passkey adds a second one and removes the first. */
const expectPasskeysKeptOnPassword = async (page: Page): Promise<void> => {
  const device = await addVirtualAuthenticator(page)
  await registerPasskeyFromAccountPage(page)
  const [first] = await listedPasskeys(page)
  await device.remove()
  const newDevice = await addVirtualAuthenticator(page)
  await registerPasskeyFromAccountPage(page)
  expect((await removePasskey(page.request, first!.id)).status()).toBe(200)
  expect(await listedPasskeys(page)).toHaveLength(1)
  await newDevice.remove()
}

/** -038: the schedule starts, an application is registered, and the feed and the directory are whole. */
const expectEverydayDoorsOpen = async (
  page: Page,
  executeQuery: RunQuery,
  known: { readonly yanisId: string; readonly filed?: string }
): Promise<void> => {
  const application = `Sales mobile ${crypto.randomUUID()}`
  expect([200, 202]).toContain((await page.request.post(START_REPORT, { data: {} })).status())
  expect((await registerApplication(page.request, application)).ok()).toBe(true)
  expect(await registeredApplications(executeQuery)).toContain(application)
  const feed = await readFeed(page.request)
  expect(feed.text).toContain(MEMBER.email)
  // An administrator with a passkey reads every decision: nothing in the feed is kept from her,
  // so what is proved is that hers is there. The specs of one worker share the server's memory,
  // and the feed may also list decisions made in the apps they started before this one.
  if (known.filed !== undefined) expect(feed.decided).toContain(known.filed)
  expect((await page.request.get(`/api/activity?userId=${known.yanisId}`)).status()).toBe(200)
  expect(await listedPeople(page.request)).toEqual([OPERATOR.name, COLLEAGUE.name, MEMBER.name])
}

/**
 * The invite links of -033, the client desk of -034, the decisions of -035 and
 * -036, the schedule, feed and directory of -038 and the tasks of -039 in one
 * app, for the regression.
 */
const deskAndDecisionsApp = (passkeys: true | { readonly requireForAdmin: true }) => {
  const desk = clientDeskApp(passkeys)
  const { inviteLinks } = inviteLinksApp(passkeys).auth
  const decisions = decisionsApp(passkeys)
  const { roles, accessRequests } = decisions.auth
  const answers = answersApp(passkeys)
  const everyday = everydayApp(passkeys)
  return {
    ...desk,
    auth: {
      ...desk.auth,
      inviteLinks,
      roles: [...roles, ...everyday.auth.roles],
      accessRequests,
      scopeTables: everyday.auth.scopeTables,
    },
    tables: [...desk.tables, { ...answers.tables[1], id: 3 }],
    automations: [...decisions.automations, ...everyday.automations, ...answers.automations],
    forms: answers.forms,
    pages: [...desk.pages, ...answers.pages.slice(passkeyPages.length)],
  } as const
}

/** The inbox draws a form's questions only on a server that lets answers be read. */
const ANSWERS_ENV = { ...PASSKEY_SERVER_ENV, ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'true' } as const

/**
 * The back office where agents look after the staff (-040, -041). `staff-desk`
 * opens accounts, gives roles and bans by itself, and files an arrival once
 * whoever asked agrees. `people-office` opens an account once somebody approves
 * it; a new starter's file sent by another tool asks it too. `staff-round`
 * opens accounts on a schedule an administrator may also start by hand (-046).
 */
const staffApp = (passkeys: true | { readonly requireForAdmin: true }) =>
  ({
    ...guardedApp,
    auth: { ...guardedApp.auth, passkeys, apiKeys: true },
    tables: [
      ...guardedApp.tables,
      {
        id: 2,
        name: 'arrivals',
        fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
        permissions: { read: 'authenticated', create: 'authenticated' },
      },
    ],
    agents: [
      {
        name: 'staff-desk',
        role: 'member',
        systemPrompt: 'You look after the accounts of the people who work here.',
        tools: {
          tables: ['arrivals'],
          actions: ['record.create', 'auth.createUser', 'auth.assignRole', 'auth.banUser'],
        },
        approval: { mode: 'selective', required: ['record.create'], timeout: 3600 },
      },
      {
        name: 'people-office',
        role: 'admin',
        systemPrompt: 'You open the account of each new starter.',
        tools: { tables: ['arrivals'], actions: ['auth.createUser'] },
        approval: { mode: 'selective', required: ['auth.createUser'], timeout: 3600 },
      },
      {
        name: 'staff-round',
        role: 'admin',
        systemPrompt: 'You open, on the first of the month, the accounts still missing.',
        tools: { tables: ['arrivals'], actions: ['auth.createUser'] },
        schedule: {
          cron: '0 4 29 2 *',
          timezone: 'UTC',
          taskPrompt: 'Open the account of Odile Garnier, who starts today.',
        },
      },
    ],
    automations: [
      {
        name: 'new-starter',
        trigger: { type: 'webhook', method: 'POST' },
        actions: [
          {
            name: 'open',
            type: 'ai',
            operator: 'agent',
            props: {
              agent: 'people-office',
              task: 'Open the account of {{trigger.data.name}}',
              maxSteps: 3,
            },
          },
          respondWithStepOutput('{{steps.open}}'),
        ],
      },
    ],
    pages: [
      ...passkeyPages,
      {
        name: 'staff',
        path: '/staff',
        meta: { lang: 'en-US', title: 'Staff', description: 'Ask the staff desk' },
        components: [
          { type: 'text', element: 'h1', content: 'Staff' },
          { type: 'ai-chat', agent: 'staff-desk', placeholder: 'Ask the staff desk…' },
        ],
      },
    ],
  }) as const

const OFFICE_APPROVALS = '/api/agents/people-office/approvals'

/** What an agent is seeded to call when a message holds `cue`. */
interface AgentCall {
  readonly cue: string
  readonly name: string
  readonly arguments: Record<string, unknown>
}

/** Opening the account of a new starter, whom the app has never seen. */
const openAccount = (name: string, email: string, role: 'admin' | 'member'): AgentCall => ({
  cue: `account of ${name}`,
  name: 'auth.createUser',
  arguments: { name, email, password: 'Genet-Marine-47!', role },
})

/** The agent makes `calls`, one per answer of its model, to a message holding their cues. */
const seedCalls = async (ai: AiTestHelper, calls: readonly AgentCall[]): Promise<void> => {
  for (const call of calls) {
    await ai.seedToolCallResponse(call.cue, [{ name: call.name, arguments: call.arguments }], {
      once: true,
    })
  }
}

/** What became of each call of a streamed turn, as the chat is told it. */
const toldOf = async (answer: APIResponse): Promise<readonly Record<string, unknown>[]> =>
  eventsOfType(parseChatStream(await answer.text()), 'tool_result').map(
    ({ id: _callId, ...told }) => told
  )

/** The caller asks `agent` for `calls` in one turn; answers what became of each. */
const askAgent = async (
  request: APIRequestContext,
  ai: AiTestHelper,
  agent: string,
  calls: readonly AgentCall[]
): Promise<readonly Record<string, unknown>[]> => {
  await seedCalls(ai, calls)
  const answered = await request.post('/api/ai/chat/stream', {
    data: {
      message: `Please see to this: ${calls.map((call) => call.cue).join(', ')}`,
      agent,
      sessionId: crypto.randomUUID(),
    },
  })
  expect(answered.status()).toBe(200)
  return toldOf(answered)
}

/** The caller asks `agent` for each of `calls` in a turn of its own; answers what became of each. */
const askAgentForEach = async (
  request: APIRequestContext,
  ai: AiTestHelper,
  agent: string,
  calls: readonly AgentCall[]
): Promise<readonly Record<string, unknown>[]> => {
  const told: Record<string, unknown>[] = []
  for (const call of calls) told.push(...(await askAgent(request, ai, agent, [call])))
  return told
}

/** The person whose chat holds a call decides on it there. */
const decideInChat = (
  request: APIRequestContext,
  id: string,
  decision: 'approve' | 'reject'
): Promise<APIResponse> => request.post(`/api/ai/chat/approvals/${id}`, { data: { decision } })

/** The ids of the requests waiting at `address` that the caller is shown. */
const waitingAt = async (
  request: APIRequestContext,
  address: string
): Promise<readonly string[]> => {
  const listed = await request.get(`${address}?status=pending`)
  expect(listed.status()).toBe(200)
  const { approvals } = (await listed.json()) as {
    readonly approvals: ReadonlyArray<{ readonly id: string }>
  }
  return approvals.map((approval) => approval.id).toSorted()
}

/** Every person's account: who, in which role, banned or not. An agent's own account is no person's. */
const storedPeople = async (executeQuery: RunQuery): Promise<readonly unknown[]> =>
  (
    await executeQuery(
      `SELECT email, role, banned FROM ${sqlFor(activeDialect()).auth('user')} WHERE email NOT LIKE '%@agents.sovrium.local' ORDER BY email`
    )
  ).rows.map((row) => {
    // SQLite keeps a yes or a no as 1 or 0
    const { banned, ...person } = row as { readonly banned: unknown }
    return { ...person, banned: typeof banned === 'number' ? banned === 1 : banned }
  })

/** The caller registers an application that keeps a secret; answers its public id. */
const registerPayroll = async (request: APIRequestContext): Promise<string> => {
  const registered = await request.post('/api/auth/oauth2/register', {
    data: {
      client_name: 'Payroll',
      redirect_uris: ['https://payroll.acme.example/callback'],
      token_endpoint_auth_method: 'client_secret_post',
      grant_types: ['authorization_code', 'refresh_token'],
    },
  })
  expect(registered.ok(), await registered.text()).toBe(true)
  return ((await registered.json()) as { readonly client_id: string }).client_id
}

const renameApplication = (request: APIRequestContext, clientId: string): Promise<APIResponse> =>
  request.post('/api/auth/oauth2/update-client', {
    data: {
      client_id: clientId,
      update: {
        client_name: 'Payroll and expenses',
        redirect_uris: ['https://expenses.acme.example/callback'],
      },
    },
  })

const rotateApplicationSecret = (
  request: APIRequestContext,
  clientId: string
): Promise<APIResponse> =>
  request.post('/api/auth/oauth2/client/rotate-secret', { data: { client_id: clientId } })

const deleteApplication = (request: APIRequestContext, clientId: string): Promise<APIResponse> =>
  request.post('/api/auth/oauth2/delete-client', { data: { client_id: clientId } })

/** What the caller is answered when she renames it, changes its secret, then deletes it. */
const applicationChangeStatuses = async (
  request: APIRequestContext,
  clientId: string
): Promise<readonly number[]> => [
  (await renameApplication(request, clientId)).status(),
  (await rotateApplicationSecret(request, clientId)).status(),
  (await deleteApplication(request, clientId)).status(),
]

/** The application as it is stored, its name, addresses and secret included. */
const storedApplication = async (executeQuery: RunQuery, clientId: string): Promise<unknown> =>
  (
    await executeQuery(
      `SELECT * FROM ${sqlFor(activeDialect()).auth('oauth_client')} WHERE client_id = ${lit(clientId)}`
    )
  ).rows[0]

/** The back office where people share one client with a colleague (-043). */
const sharingApp = (passkeys: true | { readonly requireForAdmin: true }) =>
  ({
    ...guardedApp,
    auth: { ...guardedApp.auth, passkeys, apiKeys: true },
    tables: [
      ...guardedApp.tables,
      {
        id: 2,
        name: 'clients',
        fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
        permissions: {
          read: 'authenticated',
          comment: 'authenticated',
          create: 'authenticated',
          update: 'authenticated',
          share: 'authenticated',
        },
      },
    ],
  }) as const

/** A client's history as the caller reads it: its text, and what each entry did. */
const readHistory = async (request: APIRequestContext, client: string) => {
  const answered = await request.get(`${client}/history`)
  expect(answered.status()).toBe(200)
  const text = await answered.text()
  const { history } = JSON.parse(text) as {
    readonly history: ReadonlyArray<{ readonly action: string }>
  }
  return { text, actions: history.map((entry) => entry.action) }
}

/**
 * The keys somebody who knows an account's id could try for its first passkey:
 * the one stored for `holderId` with the ids exchanged, and the usual ways to
 * make a key of an id.
 */
const keysMadeOf = (
  accountId: string,
  known: { readonly stored: string; readonly holderId: string }
): readonly string[] => [
  known.stored.replaceAll(known.holderId, accountId),
  `first-passkey-${accountId}`,
  accountId,
  createHash('sha256').update(accountId).digest('hex'),
  createHash('sha256').update(`first-passkey-${accountId}`).digest('hex'),
]

/** What the caller is told of each key when she removes it, then renames it. */
const toldOfKeys = async (request: APIRequestContext, keys: readonly string[]) => {
  const told: { readonly status: number; readonly body: string }[] = []
  for (const id of keys) {
    for (const answer of [
      await removePasskey(request, id),
      await request.post('/api/auth/passkey/update-passkey', { data: { id, name: 'Mine' } }),
    ]) {
      told.push({ status: answer.status(), body: await answer.text() })
    }
  }
  return told
}

/** The back office with an agent that reads and files the contracts kept on the server (-045). */
const contractsApp = (passkeys: true | { readonly requireForAdmin: true }) =>
  ({
    ...guardedApp,
    auth: { ...guardedApp.auth, passkeys, apiKeys: true },
    agents: [
      {
        name: 'contract-filer',
        role: 'member',
        systemPrompt: 'You find the contracts people ask about and file them by client.',
        tools: {
          tables: ['notes'],
          actions: ['computer.read', 'computer.move'],
          computer: { folders: ['contracts'] },
        },
        permissions: { type: 'agent', trigger: ['admin'] },
      },
    ],
  }) as const

/** The same app once its agent no longer reads the files of the server (-048, -049). */
const contractsAppWithoutFiles = () => {
  const app = contractsApp(GUARDED)
  const [{ name, role, systemPrompt, permissions }] = app.agents
  const tools = { tables: ['notes'], actions: ['record.read' as const] }
  return { ...app, agents: [{ name, role, systemPrompt, tools, permissions }] }
}

const FILER_APPROVALS = '/api/agents/contract-filer/approvals'
const CONTRACT = 'maison-lefevre-2026.txt'
const FILED_CONTRACT = 'maison-lefevre/2026.txt'
const CONTRACT_TEXT = 'Service agreement with Maison Lefèvre. Monthly fee 480 EUR.'

const READ_CONTRACT: AgentCall = {
  cue: 'the fee of Maison Lefèvre',
  name: 'computer.read',
  arguments: { folder: 'contracts', path: CONTRACT },
}

const FILE_CONTRACT: AgentCall = {
  cue: 'file the Lefèvre contract',
  name: 'computer.move',
  arguments: { folder: 'contracts', path: CONTRACT, to: FILED_CONTRACT },
}

/**
 * Two past conversations of the caller: `lefevre-fee`, where an agent read a
 * contract kept on the server, and `team-lunch`, with the app's assistant.
 */
const talkOfContractAndLunch = async (
  request: APIRequestContext,
  ai: AiTestHelper
): Promise<void> => {
  await seedCalls(ai, [READ_CONTRACT])
  await ai.seedResponse(READ_CONTRACT.cue, `The contract reads: ${CONTRACT_TEXT}`)
  const asked = await request.post('/api/ai/chat/stream', {
    data: {
      message: `What is ${READ_CONTRACT.cue}?`,
      agent: 'contract-filer',
      sessionId: 'lefevre-fee',
    },
  })
  expect(await toldOf(asked)).toMatchObject([{ name: 'computer.read', outcome: 'ok' }])
  const lunch = await request.post('/api/ai/chat', {
    data: { message: 'Suggest a menu for the team lunch', sessionId: 'team-lunch' },
  })
  expect(lunch.status()).toBe(200)
}

/** What an agent remembers of the operator: one fact from a contract, one from a lunch. */
const rememberContractAndLunch = async (executeQuery: RunQuery): Promise<void> => {
  const s = sqlFor(activeDialect())
  for (const [id, agent, fact] of [
    ['contract-fact', 'contract-filer', `She looks after Maison Lefèvre. ${CONTRACT_TEXT}`],
    ['lunch-fact', 'assistant', 'She has lunch with her team on Fridays.'],
  ] as const) {
    await executeQuery(
      `INSERT INTO ${s.sys('ai_facts')} (id, namespace, agent_name, user_id, fact, created_at)
       SELECT ${lit(id)}, 'people', ${lit(agent)}, id, ${lit(fact)}, ${s.now} FROM ${s.auth('user')} WHERE email = ${lit(OPERATOR.email)}`
    )
  }
}

/** The same app, whose planner shares the memory of the agent that files contracts (-050). */
const sharingMemory = (app: ReturnType<typeof contractsApp | typeof contractsAppWithoutFiles>) => {
  const memory = { facts: { enabled: true, maxFacts: 50, namespace: 'people' } }
  const planner = {
    name: 'team-planner',
    role: 'member',
    systemPrompt: 'You plan the week of the team.',
    tools: { tables: ['notes'], actions: ['record.read' as const] },
    permissions: { type: 'agent' as const, trigger: ['admin'] },
    memory,
  }
  return { ...app, agents: [...app.agents.map((agent) => ({ ...agent, memory })), planner] }
}

/** What the planner recalls of the caller, in order; an answer says nothing beside the facts. */
const recalledBy = async (request: APIRequestContext): Promise<readonly string[]> => {
  const recalled = await request.post('/api/ai/agents/team-planner/recall', {
    data: { query: 'what do you know of me' },
  })
  expect(recalled.status()).toBe(200)
  const body = (await recalled.json()) as { readonly facts: ReadonlyArray<{ fact: string }> }
  expect(Object.keys(body)).toEqual(['facts'])
  return body.facts.map(({ fact }) => fact)
}

/** What the caller's own export carries of her talks with agents, and what it says it leaves out. */
const exportedTalks = async (request: APIRequestContext) => {
  const exported = await request.get('/api/account/export')
  expect(exported.status()).toBe(200)
  const text = await exported.text()
  const body = JSON.parse(text) as {
    readonly profile: { readonly email: string }
    readonly aiConversations: ReadonlyArray<{ readonly sessionId: string }>
    readonly aiFacts: ReadonlyArray<{ readonly id: string }>
    readonly availableWithPasskey?: readonly string[]
  }
  return {
    of: body.profile.email,
    conversations: body.aiConversations.map((one) => one.sessionId).toSorted(),
    facts: body.aiFacts.map((one) => one.id).toSorted(),
    quotesTheContract: text.includes(CONTRACT_TEXT),
    availableWithPasskey: body.availableWithPasskey,
  }
}

/** What the caller is answered at each address where `agent` is used or read back. */
const agentAnswers = async (request: APIRequestContext, agent: string) => {
  const turn = { message: 'What is the fee of Maison Lefèvre?', sessionId: crypto.randomUUID() }
  const action = { action: 'computer.read', folder: 'contracts', path: CONTRACT }
  const answers = [
    await request.post('/api/ai/chat', { data: { ...turn, agent } }),
    await request.post('/api/ai/chat/stream', { data: { ...turn, agent } }),
    await request.post(`/api/agents/${agent}/chat`, { data: turn }),
    await request.post(`/api/agents/${agent}/execute`, { data: action }),
    await request.get(`/api/agents/${agent}`),
  ]
  return Promise.all(
    answers.map(async (answer) => ({
      status: answer.status(),
      body: (await answer.text()).replaceAll(agent, '{agent}'),
    }))
  )
}

/** The staff agents with the one that files contracts beside them (-047). */
const staffAndContractsApp = (passkeys: true | { readonly requireForAdmin: true }) => {
  const staff = staffApp(passkeys)
  return { ...staff, agents: [...staff.agents, ...contractsApp(passkeys).agents] } as const
}

const STAFF_ROUND = '/api/agents/staff-round/schedule/trigger'

/** `agent` answers `message` with a question instead of a reply; answers the question's id. */
const askedBack = async (
  request: APIRequestContext,
  ai: AiTestHelper,
  agent: string,
  asked: { readonly message: string; readonly question: string }
): Promise<string> => {
  const requestedSchema = {
    type: 'object',
    properties: { answer: { type: 'string' } },
    required: ['answer'],
  }
  await ai.seedToolCallResponse(
    asked.message,
    [{ name: 'ask_user', arguments: { message: asked.question, requestedSchema } }],
    { once: true }
  )
  const paused = await request.post('/api/ai/chat/stream', {
    data: { message: asked.message, agent, sessionId: crypto.randomUUID() },
  })
  const [question] = eventsOfType(parseChatStream(await paused.text()), 'elicit')
  expect(question).toMatchObject({ message: asked.question })
  return String(question?.['elicitationId'])
}

/** The caller answers the question an agent asked. */
const answerBack = (request: APIRequestContext, id: string, answer: string): Promise<APIResponse> =>
  request.post(`/api/ai/chat/elicitations/${id}`, {
    data: { action: 'accept', content: { answer } },
  })

/** The past conversations the caller is listed. */
const listedConversations = async (request: APIRequestContext, query = '') => {
  const listed = await request.get(`/api/ai/conversations${query}`)
  expect(listed.status()).toBe(200)
  const { conversations, total } = (await listed.json()) as {
    readonly conversations: ReadonlyArray<{ readonly sessionId: string }>
    readonly total: number
  }
  return { sessions: conversations.map((one) => one.sessionId).toSorted(), total }
}

/** The passkeys of -037 and -044, the applications of -042 and the shared client of -043 in one app, for the regression. */
const accountsApp = {
  ...keysApp(GUARDED),
  tables: sharingApp(GUARDED).tables,
} as const

/**
 * The client desk and its decisions with the staff agents of -040 and -041, the
 * contracts of -045 and clients people may share (-043) in one app, for the
 * regression.
 */
const deskStaffAndContractsApp = (passkeys: true | { readonly requireForAdmin: true }) => {
  const desk = deskAndDecisionsApp(passkeys)
  const staff = staffApp(passkeys)
  const [, arrivals] = staff.tables
  const [, shareable] = sharingApp(passkeys).tables
  return {
    ...desk,
    tables: [
      ...desk.tables.map((table) => (table.name === 'clients' ? shareable : table)),
      { ...arrivals, id: 4 },
    ],
    agents: [...desk.agents, ...staff.agents, ...contractsApp(passkeys).agents],
    automations: [...desk.automations, ...staff.automations],
    pages: [...desk.pages, ...staff.pages.slice(passkeyPages.length)],
  } as const
}

test.afterEach(removePersonFolders)

test.describe('US-AUTH-PASSKEYS-002: Require Passkey for Admin', () => {
  test(
    'APP-AUTH-PASSKEYS-ADMIN-001: an admin password session gets 404 from the admin plane yet can still register a passkey',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: requireForAdmin, and the operator signed in with her password
      await startServerWithSchema(guardedApp, { adminBootstrap: OPERATOR, env: PASSKEY_SERVER_ENV })
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      await addVirtualAuthenticator(page)

      // WHEN: she knocks on the admin plane, then adds a passkey
      // THEN: both admin doors answer 404, and the passkey registers anyway
      await expectPasswordAdminHeldButCanRegister(page)
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-002: after signing in with that passkey the same admin reaches the admin plane',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the operator registered a passkey from her password session
      await startServerWithSchema(guardedApp, { adminBootstrap: OPERATOR, env: PASSKEY_SERVER_ENV })
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      await addVirtualAuthenticator(page)
      await registerPasskeyFromAccountPage(page)

      // WHEN: she signs in again with the passkey
      // THEN: the admin API and the console both open
      await expectPasskeyAdminAdmitted(page)
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-003: a member password session is unaffected by the requirement',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: requireForAdmin, and a member signed in with a password and no passkey
      await startServerWithSchema(guardedApp, { adminBootstrap: OPERATOR, env: PASSKEY_SERVER_ENV })
      await createAuthenticatedMember({
        email: 'yanis.morel@acme.example',
        password: 'Tilleul-Gare-29!',
      })

      // WHEN: the member reads the notes they are allowed to read
      const notes = await page.request.get('/api/tables/notes/records')

      // THEN: it works with no passkey asked for
      expect(notes.status()).toBe(200)
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-004: an admin password session is answered 404 by the account update door and changes no role, while her passkey session changes it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: requireForAdmin, a member, and the operator signed in with her
      // password, holding a passkey she has not signed in with
      await startServerWithSchema(guardedApp, { adminBootstrap: OPERATOR, env: PASSKEY_SERVER_ENV })
      const { user: member } = await createAuthenticatedMember(MEMBER)
      await page.context().clearCookies()
      await passwordOperatorWithPasskey(page, signIn)

      // WHEN: her password session asks to make the member a viewer
      const held = await page.request.patch(`/api/auth/admin/users/${member.id}`, {
        data: { role: 'viewer' },
      })

      // THEN: it is answered 404 and the member keeps his role
      expect(held.status()).toBe(404)
      expect(await storedRole(executeQuery, MEMBER.email)).toBe('member')

      // WHEN (control): she signs in with her passkey and asks the same
      await passkeyOperator(page)
      const admitted = await page.request.patch(`/api/auth/admin/users/${member.id}`, {
        data: { role: 'viewer' },
      })

      // THEN: the change is made
      expect(admitted.status()).toBe(200)
      expect(await storedRole(executeQuery, MEMBER.email)).toBe('viewer')
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-005: an admin password session is answered 404 by the invitation door and invites nobody, while her passkey session invites',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, executeQuery, mailpit }) => {
      // GIVEN: requireForAdmin, and the operator signed in with her password,
      // holding a passkey she has not signed in with
      await startServerWithSchema(guardedApp, { adminBootstrap: OPERATOR, env: PASSKEY_SERVER_ENV })
      await passwordOperatorWithPasskey(page, signIn)
      const newcomer = mailpit.email('lucie')

      // WHEN: her password session invites Lucie
      const held = await page.request.post('/api/auth/admin/invite-user', {
        data: { email: newcomer, name: 'Lucie Fabre', role: 'member' },
      })

      // THEN: it is answered 404 and no account waits for Lucie
      expect(held.status()).toBe(404)
      const pending = await accountsAt(executeQuery, newcomer)
      expect(pending.rows).toHaveLength(0)

      // WHEN (control): she signs in with her passkey and invites Lucie
      await passkeyOperator(page)
      const admitted = await page.request.post('/api/auth/admin/invite-user', {
        data: { email: newcomer, name: 'Lucie Fabre', role: 'member' },
      })

      // THEN: the invitation is made
      expect(admitted.status()).toBe(200)
      const invited = await accountsAt(executeQuery, newcomer)
      expect(invited.rows).toHaveLength(1)
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-006: an admin password session is answered 404 by the account members list, which her passkey session reads',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, createAuthenticatedMember }) => {
      // GIVEN: requireForAdmin, a member, and the operator signed in with her
      // password, holding a passkey she has not signed in with
      await startServerWithSchema(guardedApp, { adminBootstrap: OPERATOR, env: PASSKEY_SERVER_ENV })
      await createAuthenticatedMember(MEMBER)
      await page.context().clearCookies()
      await passwordOperatorWithPasskey(page, signIn)

      // WHEN: her password session reads the list of the app's members
      const held = await page.request.get('/api/account/lists/members')

      // THEN: it is answered 404, naming no member
      expect(held.status()).toBe(404)
      expect(await held.text()).not.toContain(MEMBER.email)

      // WHEN (control): she signs in with her passkey and reads it
      await passkeyOperator(page)
      const admitted = await page.request.get('/api/account/lists/members')

      // THEN: the list names the member
      expect(admitted.status()).toBe(200)
      expect(await admitted.text()).toContain(MEMBER.email)
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-007: an admin password session is answered 404 by the account invitations list, which her passkey session reads',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, mailpit }) => {
      // GIVEN: requireForAdmin, an outstanding invitation the operator made
      // with her passkey, and the operator signed in again with her password
      await startServerWithSchema(guardedApp, { adminBootstrap: OPERATOR, env: PASSKEY_SERVER_ENV })
      await passwordOperatorWithPasskey(page, signIn)
      await passkeyOperator(page)
      const newcomer = mailpit.email('lucie')
      const invited = await page.request.post('/api/auth/admin/invite-user', {
        data: { email: newcomer, name: 'Lucie Fabre', role: 'member' },
      })
      expect(invited.status()).toBe(200)
      await page.context().clearCookies()
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })

      // WHEN: her password session reads the list of outstanding invitations
      const held = await page.request.get('/api/account/lists/invitations')

      // THEN: it is answered 404, naming nobody invited
      expect(held.status()).toBe(404)
      expect(await held.text()).not.toContain(newcomer)

      // WHEN (control): she signs in with her passkey and reads it
      await passkeyOperator(page)
      const admitted = await page.request.get('/api/account/lists/invitations')

      // THEN: the list names Lucie
      expect(admitted.status()).toBe(200)
      expect(await admitted.text()).toContain(newcomer)
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-008: an admin password session changes no group and reads no member of the organisation or of a group she is not in, while the groups stay readable and her passkey session manages them',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, createAuthenticatedMember }) => {
      // GIVEN: requireForAdmin, a marketing group, Yanis, a member, and the
      // operator signed in with her password, holding a passkey
      await startServerWithSchema(guardedApp, { adminBootstrap: OPERATOR, env: PASSKEY_SERVER_ENV })
      const { user: yanis } = await createAuthenticatedMember(MEMBER)
      await page.context().clearCookies()
      await passwordOperatorWithPasskey(page, signIn)

      // WHEN: her password session creates a group, adds Yanis to marketing, and
      // reads the organisation's members and the group's
      // THEN: each is refused, nothing changes, and she still reads the groups
      await expectGroupsHeld(page, yanis.id)

      // WHEN (control): she signs in with her passkey and does the same
      await passkeyOperator(page)

      // THEN: the group exists, Yanis is in marketing, and both lists name him
      await expectGroupsManaged(page, yanis.id)
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-009: an admin password session is answered 404 when it asks which groups another account is in, while it still reads its own and her passkey session reads both',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, createAuthenticatedMember }) => {
      // GIVEN: requireForAdmin, and Yanis, a member the operator put in the
      // marketing group with her passkey session
      await startServerWithSchema(guardedApp, { adminBootstrap: OPERATOR, env: PASSKEY_SERVER_ENV })
      const { user: yanis } = await createAuthenticatedMember(MEMBER)
      await page.context().clearCookies()
      await passwordOperatorWithPasskey(page, signIn)
      await passkeyOperator(page)
      const added = await page.request.post('/api/auth/organization/add-team-member', {
        data: { teamId: await groupId(page, MARKETING), userId: yanis.id },
      })
      expect(added.status()).toBe(200)

      // THEN (control): that session reads which groups Yanis is in
      const yanisGroups = `/api/auth/organization/list-user-teams?userId=${yanis.id}`
      const admitted = await page.request.get(yanisGroups)
      expect(admitted.status()).toBe(200)
      expect(await admitted.text()).toContain(MARKETING)

      // WHEN: she signs in again with her password and asks the same, then
      // which groups she is in herself
      await page.context().clearCookies()
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      const held = await page.request.get(yanisGroups)
      const own = await page.request.get('/api/auth/organization/list-user-teams')

      // THEN: her own groups are answered, and Yanis's are not
      expect(own.status()).toBe(200)
      expect(held.status()).toBe(404)
      expect(await held.text()).not.toContain(MARKETING)
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-015: an admin password session neither reads nor gives, changes or withdraws a record grant, while her passkey session does and both file records',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      startServerWithSchema,
      signIn,
      createAuthenticatedMember,
      executeQuery,
      webhook,
    }) => {
      // GIVEN: requireForAdmin, record grants over the clients, Yanis, a member,
      // and the operator signed in with her password, holding a passkey
      await startServerWithSchema(doorsApp(webhook.getEndpointUrl(), GUARDED), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      const { user: yanis } = await createAuthenticatedMember(MEMBER)
      await page.context().clearCookies()
      await passwordOperatorWithPasskey(page, signIn)

      // AND (control): the app's own tables stay hers: she files a client
      const harbour = await fileClient(page, 'Harbour Refit')

      // WHEN: her password session gives Yanis that client
      const heldGift = await page.request.post(GRANTS, grantOf(yanis.id, harbour, 'client-reader'))

      // THEN: it is answered 404 and no grant is stored
      expect(heldGift.status()).toBe(404)
      expect(await storedGrantRoles(executeQuery)).toEqual([])

      // WHEN (control): she signs in with her passkey, gives it, changes its
      // role, and gives then withdraws a second one
      await passkeyOperator(page)
      const given = await page.request.post(GRANTS, grantOf(yanis.id, harbour, 'client-reader'))
      expect(given.status()).toBe(201)
      const grant = `${GRANTS}/${((await given.json()) as { id: string }).id}`
      const changed = await page.request.patch(grant, {
        data: { fields: { role: 'client-editor' } },
      })
      expect(changed.status()).toBe(200)
      const second = await page.request.post(GRANTS, grantOf(yanis.id, harbour, 'client-reader'))
      expect(second.status()).toBe(201)
      const withdrawn = await page.request.delete(
        `${GRANTS}/${((await second.json()) as { id: string }).id}`
      )

      // THEN: the grant she changed is the one that stands, and she reads it
      expect(withdrawn.status()).toBe(204)
      expect(await storedGrantRoles(executeQuery)).toEqual(['client-editor'])
      expect(await (await page.request.get(GRANTS)).text()).toContain(MEMBER.email)

      // WHEN: she signs in again with her password and reads, changes and
      // withdraws that grant
      await page.context().clearCookies()
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      const listed = await page.request.get(GRANTS)
      const read = await page.request.get(grant)
      const heldChange = await page.request.patch(grant, {
        data: { fields: { role: 'client-reader' } },
      })
      const heldWithdrawal = await page.request.delete(grant)

      // THEN: each is answered 404, naming nobody, and the grant stands
      expect([listed, read, heldChange, heldWithdrawal].map((answer) => answer.status())).toEqual([
        404, 404, 404, 404,
      ])
      expect(await listed.text()).not.toContain(MEMBER.email)
      expect(await storedGrantRoles(executeQuery)).toEqual(['client-editor'])
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-016: an admin password session is answered 404 by the five webhook routes of a table and sends nothing, while her passkey session manages them',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      startServerWithSchema,
      signIn,
      createAuthenticatedMember,
      executeQuery,
      webhook,
    }) => {
      // GIVEN: requireForAdmin, a webhook on the orders, and the operator signed
      // in with her password, holding a passkey
      await startServerWithSchema(doorsApp(webhook.getEndpointUrl(), GUARDED), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      await createAuthenticatedMember(MEMBER)
      await page.context().clearCookies()
      await passwordOperatorWithPasskey(page, signIn)

      // AND (control): the orders stay hers to write: one is filed and delivered
      const deliveryId = await fileDeliveredOrder(page, executeQuery)

      // WHEN: her password session reads the webhooks, their log and one
      // delivery, sends it again, and sends a test
      const held = await webhookStatuses(page.request, deliveryId)

      // THEN: each is answered 404, and nothing more was sent
      expect(held).toEqual(EVERY_WEBHOOK_ROUTE(404))
      expect(await loggedDeliveries(executeQuery, 1)).toEqual([deliveryId])

      // WHEN (control): she signs in with her passkey and does the same
      await passkeyOperator(page)

      // THEN: each route answers her
      expect(await webhookStatuses(page.request, deliveryId)).toEqual(EVERY_WEBHOOK_ROUTE(200))
    }
  )

  test(
    "APP-AUTH-PASSKEYS-ADMIN-017: an admin password session is answered 404 when it clears somebody's two-step lock and the lock stays, while her passkey session clears it",
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      startServerWithSchema,
      signIn,
      createAuthenticatedMember,
      executeQuery,
      webhook,
    }) => {
      // GIVEN: requireForAdmin, Yanis, whose second step is locked, and the
      // operator signed in with her password, holding a passkey
      await startServerWithSchema(doorsApp(webhook.getEndpointUrl(), GUARDED), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      const { user: yanis } = await createAuthenticatedMember(MEMBER)
      await page.context().clearCookies()
      await passwordOperatorWithPasskey(page, signIn)
      await lockSecondStep(executeQuery, yanis.id)

      // WHEN: her password session clears the lock
      const held = await page.request.post(UNLOCK, { data: { userId: yanis.id } })

      // THEN: it is answered 404 and the wrong codes still count
      expect(held.status()).toBe(404)
      expect(await wrongCodesOf(executeQuery, yanis.id)).toBe(10)

      // WHEN (control): she signs in with her passkey and clears it
      await passkeyOperator(page)
      const cleared = await page.request.post(UNLOCK, { data: { userId: yanis.id } })

      // THEN: the lock is gone
      expect(cleared.status()).toBe(200)
      expect(await wrongCodesOf(executeQuery, yanis.id)).toBe(0)
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-018: an admin password session is answered 404 by the list of people who connected an account, which her passkey session reads',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, createAuthenticatedMember, webhook }) => {
      // GIVEN: requireForAdmin, a connection each person makes for herself,
      // which Yanis made, and the operator signed in with her password, holding a passkey
      await startServerWithSchema(doorsApp(webhook.getEndpointUrl(), GUARDED), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      const { user: yanis } = await createAuthenticatedMember(MEMBER)
      await page.context().clearCookies()
      await passwordOperatorWithPasskey(page, signIn)

      // WHEN: her password session reads who connected an account
      const held = await page.request.get(ROSTER)

      // THEN: it is answered as a connection the app does not have
      const unknown = await page.request.get('/api/connections/no-such-connection/users')
      expect(held.status()).toBe(404)
      expect(await held.json()).toEqual(await unknown.json())

      // WHEN (control): she signs in with her passkey and reads it
      await passkeyOperator(page)
      const admitted = await page.request.get(ROSTER)

      // THEN: the list names Yanis
      expect(admitted.status()).toBe(200)
      expect(await admitted.json()).toMatchObject({ users: [{ userId: yanis.id }] })
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-019: an admin password session is answered 404 by the click split of a link, as by every other analytics report, and her passkey session reads both',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, createAuthenticatedMember, webhook }) => {
      // GIVEN: requireForAdmin, analytics on, and the operator signed in with
      // her password, holding a passkey
      await startServerWithSchema(doorsApp(webhook.getEndpointUrl(), GUARDED), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      await createAuthenticatedMember(MEMBER)
      await page.context().clearCookies()
      await passwordOperatorWithPasskey(page, signIn)
      const today = new Date().toISOString()
      const overview = `/api/analytics/overview?from=${today}&to=${today}`

      // WHEN: her password session reads an analytics report and the click split
      // THEN: both are answered 404
      expect((await page.request.get(overview)).status()).toBe(404)
      expect((await page.request.get(SPLIT)).status()).toBe(404)

      // WHEN (control): she signs in with her passkey and reads both
      await passkeyOperator(page)

      // THEN: both answer
      expect((await page.request.get(overview)).status()).toBe(200)
      expect((await page.request.get(SPLIT)).status()).toBe(200)
    }
  )

  test(
    "APP-AUTH-PASSKEYS-ADMIN-020: an admin's API key is answered 404 by the record grants, the connection list, the click split, the two-step unlock and the webhook routes, even minted from her passkey session, and keeps the app's own tables",
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      startServerWithSchema,
      signIn,
      createAuthenticatedMember,
      executeQuery,
      webhook,
    }) => {
      // GIVEN: requireForAdmin, Yanis, whose second step is locked, and a key the
      // operator minted while signed in with her passkey
      await startServerWithSchema(doorsApp(webhook.getEndpointUrl(), GUARDED), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      const { user: yanis } = await createAuthenticatedMember(MEMBER)
      await page.context().clearCookies()
      await passwordOperatorWithPasskey(page, signIn)
      await lockSecondStep(executeQuery, yanis.id)
      await passkeyOperator(page)
      const script = await keyClient(page)

      // AND (control): the key files an order, which is delivered
      const filed = await script.post('/api/tables/orders/records', {
        data: { fields: { customer: 'Boulangerie Ferrand' } },
      })
      expect(filed.status()).toBe(201)
      const deliveryId = (await loggedDeliveries(executeQuery, 1))[0]!

      // WHEN: the key knocks on each administration door
      const doors = await adminDoorStatuses(script, yanis.id)
      const webhooks = await webhookStatuses(script, deliveryId)

      // THEN: each is answered 404; the lock stays and nothing more was sent
      expect(doors).toEqual({ grants: 404, roster: 404, split: 404, unlock: 404 })
      expect(webhooks).toEqual(EVERY_WEBHOOK_ROUTE(404))
      expect(await wrongCodesOf(executeQuery, yanis.id)).toBe(10)
      expect(await loggedDeliveries(executeQuery, 1)).toEqual([deliveryId])
      await script.dispose()
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-021: without the requirement an admin password session and her API key keep every administration door, and a member is answered 404 by each',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      startServerWithSchema,
      signIn,
      createAuthenticatedMember,
      executeQuery,
      webhook,
    }) => {
      // GIVEN: passkeys offered and not required, Yanis, a member whose second
      // step is locked, and the operator signed in with her password
      await startServerWithSchema(doorsApp(webhook.getEndpointUrl(), true), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      const { user: yanis } = await createAuthenticatedMember(MEMBER)
      await lockSecondStep(executeQuery, yanis.id)

      // WHEN: Yanis knocks on each administration door
      // THEN: each is answered 404
      expect(await adminDoorStatuses(page.request, yanis.id)).toEqual({
        grants: 404,
        roster: 404,
        split: 404,
        unlock: 404,
      })
      expect(await webhookStatuses(page.request, '1')).toEqual(EVERY_WEBHOOK_ROUTE(404))

      // WHEN: the operator does, with her password session, then with a key
      await page.context().clearCookies()
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      const deliveryId = await fileDeliveredOrder(page, executeQuery)
      const script = await keyClient(page)

      // THEN: each answers both
      expect(await adminDoorStatuses(page.request, yanis.id)).toEqual({
        grants: 200,
        roster: 200,
        split: 200,
        unlock: 200,
      })
      expect(await webhookStatuses(page.request, deliveryId)).toEqual(EVERY_WEBHOOK_ROUTE(200))
      expect(await adminDoorStatuses(script, yanis.id)).toMatchObject({
        grants: 200,
        roster: 200,
        split: 200,
      })
      expect(await webhookStatuses(script, deliveryId)).toEqual(EVERY_WEBHOOK_ROUTE(200))
      await script.dispose()
    }
  )

  test(
    "APP-AUTH-PASSKEYS-ADMIN-051: the held calls of an agent only automations run are answered as an undeclared agent's to an admin password session and to her API key, and decided from her passkey session",
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, executeQuery, ai }) => {
      // GIVEN: requireForAdmin, a reminder an agent only automations run wrote,
      // waiting for a person, and the operator signed in with her password
      await startServerWithSchema(operationsApp(GUARDED), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      await passwordOperatorWithPasskey(page, signIn)
      const script = await keyClient(page)
      const heldId = await holdReminder(page, ai, executeQuery, 'INV-2026-0412')
      const undeclared = await page.request.get('/api/agents/no-such-agent/approvals')

      // WHEN: her password session, then her key, lists, reads and decides it
      for (const request of [page.request, script]) {
        const listed = await request.get(`${AGENT_APPROVALS}?status=pending`)
        const read = await request.get(`${AGENT_APPROVALS}/${heldId}`)
        const approved = await request.post(`${AGENT_APPROVALS}/${heldId}/approve`)
        const rejected = await request.post(`${AGENT_APPROVALS}/${heldId}/reject`)

        // THEN: each is answered as for an agent the app does not have
        expect([listed, read, approved, rejected].map((answer) => answer.status())).toEqual([
          404, 404, 404, 404,
        ])
        expect(await listed.json()).toEqual(await undeclared.json())
      }
      expect((await executeQuery('SELECT id FROM reminders')).rows).toHaveLength(0)

      // WHEN (control): she signs in with her passkey and approves it
      await passkeyOperator(page)
      const approved = await page.request.post(`${AGENT_APPROVALS}/${heldId}/approve`)

      // THEN: the reminder is written
      expect(approved.status()).toBe(200)
      await expect
        .poll(async () => (await executeQuery('SELECT id FROM reminders')).rows.length)
        .toBe(1)
      await script.dispose()
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-052: rebuilding the knowledge is answered 404 to an admin password session and to her API key, and runs from her passkey session',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: requireForAdmin, an agent with knowledge, and the operator signed
      // in with her password, holding a passkey and an API key
      await startServerWithSchema(operationsApp(GUARDED), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      await passwordOperatorWithPasskey(page, signIn)
      const script = await keyClient(page)
      const rebuild = '/api/ai/rag/rebuild'

      // WHEN: her password session, then her key, asks for a rebuild
      // THEN: both are answered 404
      expect((await page.request.post(rebuild, { data: { agent: 'helper' } })).status()).toBe(404)
      expect((await script.post(rebuild, { data: { agent: 'helper' } })).status()).toBe(404)

      // WHEN (control): she signs in with her passkey and asks for it
      await passkeyOperator(page)

      // THEN: the rebuild runs
      expect((await page.request.post(rebuild, { data: { agent: 'helper' } })).status()).toBe(200)
      await script.dispose()
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-024: the three addresses of the API reference are answered 404 to an admin password session and to her API key, and open from her passkey session',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: requireForAdmin, and the operator signed in with her password,
      // holding a passkey and an API key
      await startServerWithSchema(operationsApp(GUARDED), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      await passwordOperatorWithPasskey(page, signIn)
      const script = await keyClient(page)

      // WHEN: her password session, then her key, opens the API reference
      // THEN: each address is answered 404
      expect(await referenceStatuses(page.request)).toEqual([404, 404, 404])
      expect(await referenceStatuses(script)).toEqual([404, 404, 404])

      // WHEN (control): she signs in with her passkey and opens it
      await passkeyOperator(page)

      // THEN: each address answers
      expect(await referenceStatuses(page.request)).toEqual([200, 200, 200])
      await script.dispose()
    }
  )

  test(
    "APP-AUTH-PASSKEYS-ADMIN-025: an admin password session and her API key read, replay and cancel only the runs she started by hand, and her passkey session everybody's",
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: requireForAdmin, a run Yanis started by hand that waits two days,
      // and one the operator started from her password session
      await startServerWithSchema(operationsApp(GUARDED), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      await createAuthenticatedMember(MEMBER)
      const his = await startByHand(page.request, 'send-later')
      await page.context().clearCookies()
      await passwordOperatorWithPasskey(page, signIn)
      const hers = await startByHand(page.request, 'close-month', { month: '2026-11' })
      const script = await keyClient(page)

      // WHEN: her password session, then her key, lists the runs and acts on his
      for (const request of [page.request, script]) {
        // THEN: only hers is listed, his is answered as a run that does not exist
        expect(await listedRuns(request)).toEqual([hers])
        expect((await request.get('/api/automations/send-later/runs')).status()).toBe(200)
        expect(await (await request.get('/api/automations/send-later/runs')).json()).toEqual([])
        expect(await runStatuses(request, his)).toEqual({ read: 404, replay: 404, cancel: 404 })
      }
      expect(await statusOfRun(executeQuery, his)).toBe('waiting-delay')

      // AND: her own run stays hers to read and to replay
      expect((await page.request.get(`/api/automations/runs/${hers}`)).status()).toBe(200)
      expect((await page.request.post(`/api/automations/runs/${hers}/replay`)).status()).toBe(200)

      // WHEN (control): she signs in with her passkey, reads his run and cancels it
      await passkeyOperator(page)
      expect(await listedRuns(page.request)).toContain(his)
      expect((await page.request.get(`/api/automations/runs/${his}`)).status()).toBe(200)
      const cancelled = await page.request.post(`/api/automations/runs/${his}/cancel`)

      // THEN: it is cancelled
      expect(cancelled.status()).toBe(200)
      expect(await statusOfRun(executeQuery, his)).toBe('cancelled')
      await script.dispose()
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-026: an admin password session keeps the runs whose request names her as an approver, reads them and decides the request',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: requireForAdmin, and an order Yanis started, which asks the
      // administrators; the operator is signed in with her password
      await startServerWithSchema(operationsApp(GUARDED), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      await createAuthenticatedMember(MEMBER)
      const order = await startByHand(page.request, 'order-supplies', { item: 'printer paper' })
      await page.context().clearCookies()
      await passwordOperatorWithPasskey(page, signIn)

      // WHEN: she reads the run and approves its request
      expect(await listedRuns(page.request)).toEqual([order])
      expect((await page.request.get(`/api/automations/runs/${order}`)).status()).toBe(200)
      const asked = await executeQuery(
        `SELECT id FROM ${sqlFor(activeDialect()).sys('automation_approval_requests')} WHERE run_id = ${lit(order)}`
      )
      const requestId = String((asked.rows[0] as { readonly id: unknown }).id)
      const approved = await page.request.post(
        `/api/automations/runs/${order}/approvals/${requestId}/approve`
      )

      // THEN: the app's own approval is hers to give
      expect(approved.status()).toBe(200)
      await expect.poll(() => statusOfRun(executeQuery, order)).toBe('completed')
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-027: a form still in draft is answered to an admin password session and to her API key as an unknown form, and previewed from her passkey session',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: requireForAdmin, a survey in draft, a published contact form, and
      // the operator signed in with her password
      await startServerWithSchema(operationsApp(GUARDED), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      await passwordOperatorWithPasskey(page, signIn)
      const script = await keyClient(page)

      // WHEN: her password session, then her key, opens the draft by its addresses
      for (const request of [page.request, script]) {
        const statuses = [
          (await request.get('/forms/autumn-survey')).status(),
          (await request.get('/autumn')).status(),
        ]

        // THEN: no form is found, and the published one answers
        expect(statuses).toEqual([404, 404])
        expect((await request.get('/forms/contact')).status()).toBe(200)
      }

      // WHEN (control): she signs in with her passkey and opens the draft
      await passkeyOperator(page)
      await page.goto('/forms/autumn-survey')

      // THEN: it is drawn under the notice of a preview
      await expect(page.getByRole('heading', { name: 'Autumn survey' })).toBeVisible()
      await expect(
        page.getByRole('status').filter({ hasText: /only admins see this form/i })
      ).toBeVisible()
      await script.dispose()
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-028: an admin password session starts no link of her account to Sovrium Cloud, and her passkey session does',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: requireForAdmin on an app Sovrium Cloud hosts, and the operator
      // signed in with her password
      const cloud = await startStandInCloud()
      try {
        await startServerWithSchema(operationsApp(GUARDED), {
          adminBootstrap: OPERATOR,
          env: { ...PASSKEY_SERVER_ENV, ...platformSsoEnv(cloud) },
        })
        await passwordOperatorWithPasskey(page, signIn)
        const script = await keyClient(page)
        const link = { data: { provider: CLOUD_PROVIDER_ID, callbackURL: '/account' } }

        // WHEN: her password session, then her key, starts the link
        const held = await page.request.post('/api/auth/link-social', link)
        const keyed = await script.post('/api/auth/link-social', link)

        // THEN: neither leaves for the Cloud, and nothing is linked
        expect([held.status(), keyed.status()]).toEqual([404, 404])
        expect(await held.text()).not.toContain(cloud.issuer)
        expect(await cloudLinks(executeQuery)).toHaveLength(0)

        // WHEN (control): she signs in with her passkey and starts it
        await passkeyOperator(page)
        const started = await page.request.post('/api/auth/link-social', link)

        // THEN: she is sent to the Cloud
        expect(started.status()).toBe(200)
        expect(((await started.json()) as { readonly url: string }).url).toContain(cloud.issuer)
        await script.dispose()
      } finally {
        await cloud.close()
      }
    }
  )

  test(
    "APP-AUTH-PASSKEYS-ADMIN-029: an admin password session and her API key see only the invite links she made and she revokes only those, and her passkey session everybody's",
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: requireForAdmin, invite links managers and administrators make,
      // and one link made by Yanis, a manager
      await startServerWithSchema(operationsApp(GUARDED), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      await createAuthenticatedMember(MEMBER)
      await executeQuery(
        `UPDATE ${sqlFor(activeDialect()).auth('user')} SET role = 'manager' WHERE email = ${lit(MEMBER.email)}`
      )
      await page.context().clearCookies()
      await signIn({ email: MEMBER.email, password: MEMBER.password })
      const his = await makeInviteLink(page.request)

      // AND: two made by the operator, whom the app names among the makers
      await page.context().clearCookies()
      await passwordOperatorWithPasskey(page, signIn)
      const kept = await makeInviteLink(page.request)
      const ended = await makeInviteLink(page.request)
      const script = await keyClient(page)

      // WHEN: her password session, then her key, lists the links, and she revokes his
      // THEN: only hers are shown, and his is answered as a link that does not exist
      expect(await shownInviteLinks(page.request)).toEqual([kept, ended].toSorted())
      expect(await shownInviteLinks(script)).toEqual([kept, ended].toSorted())
      expect((await page.request.delete(`${INVITE_LINKS}/${his}`)).status()).toBe(404)

      // AND: one of her own is hers to revoke
      expect((await page.request.delete(`${INVITE_LINKS}/${ended}`)).status()).toBe(200)

      // WHEN (control): she signs in with her passkey, lists them and revokes his
      await passkeyOperator(page)
      expect(await shownInviteLinks(page.request)).toEqual([his, kept].toSorted())
      const revoked = await page.request.delete(`${INVITE_LINKS}/${his}`)

      // THEN: his link is gone
      expect(revoked.status()).toBe(200)
      expect(await shownInviteLinks(page.request)).toEqual([kept])
      await script.dispose()
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-030: the health check tells an admin password session and her API key what it tells anybody, its status, version and database probe unchanged, and the detail to her passkey session',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: requireForAdmin, a monitor that sends no credential, and the
      // operator signed in with her password
      await startServerWithSchema(operationsApp(GUARDED), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      const monitor = await playwrightRequest.newContext({
        baseURL: new URL((await page.request.get('/api/health')).url()).origin,
      })
      await passwordOperatorWithPasskey(page, signIn)
      const script = await keyClient(page)

      // WHEN: each asks for the plain check and for the database probe
      // THEN: each is told the status, the version and the probe, and no more
      expect(await healthAnswers(monitor)).toEqual(SHORT_HEALTH)
      expect(await healthAnswers(page.request)).toEqual(SHORT_HEALTH)
      expect(await healthAnswers(script)).toEqual(SHORT_HEALTH)

      // WHEN (control): the operator signs in with her passkey and asks again
      await passkeyOperator(page)
      const told = await healthAnswers(page.request)

      // THEN: the plain check adds the detail, and the probe is the same
      expect(told.plain.body).toMatchObject({
        status: 'ok',
        version: '3.2.0',
        app: { name: guardedApp.name },
        ai: {},
        speech: {},
      })
      expect(told.probe).toEqual(SHORT_HEALTH.probe)
      await Promise.all([monitor.dispose(), script.dispose()])
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-031: a page draws an admin password session no members list and no Access or Permissions tab on a record, as it draws a member, and all three to her passkey session',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: requireForAdmin, a page listing the members beside her own
      // sessions, a page opening a client's sheet, and the operator signed in
      // with her password
      await startServerWithSchema(operationsApp(GUARDED), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      await passwordOperatorWithPasskey(page, signIn)
      const harbour = await fileClient(page, 'Harbour Refit')
      const members = page.getByRole('table', { name: 'Members' })
      const sheet = page.getByRole('dialog')

      // WHEN: she opens the people page
      await page.goto('/people')

      // THEN: her own sessions are listed, and no members list is drawn
      await expect(page.getByRole('table', { name: 'My sessions' })).toBeVisible()
      await expect(members).toHaveCount(0)

      // WHEN: she opens the client
      await page.goto(`/clients?record=${harbour}`)

      // THEN: the sheet has its Activity tab, and neither Access nor Permissions
      await expect(sheet.getByRole('tab', { name: 'Activity' })).toBeVisible()
      await expect(sheet.getByRole('tab', { name: 'Access' })).toHaveCount(0)
      await expect(sheet.getByRole('tab', { name: 'Permissions' })).toHaveCount(0)

      // WHEN (control): she signs in with her passkey and opens both again
      await passkeyOperator(page)
      await page.goto('/people')
      await expect(members.getByText(OPERATOR.name)).toBeVisible()
      await page.goto(`/clients?record=${harbour}`)

      // THEN: the three are drawn
      await expect(sheet.getByRole('tab', { name: 'Access' })).toBeVisible()
      await expect(sheet.getByRole('tab', { name: 'Permissions' })).toBeVisible()
    }
  )

  test(
    "APP-AUTH-PASSKEYS-ADMIN-032: without the requirement an admin password session and her API key keep the agent's held calls, the rebuild, the API reference, every run, the draft form, every invite link and the detail of the health check",
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, createAuthenticatedMember }) => {
      // GIVEN: passkeys offered and not required, a run Yanis started, and the
      // operator signed in with her password
      await startServerWithSchema(operationsApp(true), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      await createAuthenticatedMember(MEMBER)
      const his = await startByHand(page.request, 'close-month', { month: '2026-11' })
      await page.context().clearCookies()
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      const script = await keyClient(page)

      // WHEN: her password session, then her key, goes through each door
      for (const request of [page.request, script]) {
        // THEN: each opens
        expect((await request.get(AGENT_APPROVALS)).status()).toBe(200)
        expect(
          (await request.post('/api/ai/rag/rebuild', { data: { agent: 'helper' } })).status()
        ).toBe(200)
        expect(await referenceStatuses(request)).toEqual([200, 200, 200])
        expect(await listedRuns(request)).toContain(his)
        expect(await shownInviteLinks(request)).toEqual([])
        expect((await healthAnswers(request)).plain.body).toHaveProperty('ai')
      }
      expect((await page.request.get('/forms/autumn-survey')).status()).toBe(200)
      await script.dispose()
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-033: where the app names no maker of invite links, an admin password session and her API key are answered as somebody who may not make one, and her passkey session makes it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: requireForAdmin, invite links whose makers the app does not name,
      // and what Yanis, a member, is answered when he asks for one
      await startServerWithSchema(inviteLinksApp(GUARDED), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      await createAuthenticatedMember(MEMBER)
      const refused = await page.request.post(INVITE_LINKS, { data: { role: 'member' } })
      expect(refused.status()).toBe(404)
      await page.context().clearCookies()
      await passwordOperatorWithPasskey(page, signIn)
      const script = await keyClient(page)

      // WHEN: the operator's password session, then her key, asks for one
      for (const request of [page.request, script]) {
        const held = await request.post(INVITE_LINKS, { data: { role: 'member' } })

        // THEN: she is answered as Yanis was
        expect(held.status()).toBe(404)
        expect(await held.json()).toEqual(await refused.json())
      }

      // AND: no link was made
      expect(
        (await executeQuery(`SELECT id FROM ${sqlFor(activeDialect()).auth('invite_link')}`)).rows
      ).toHaveLength(0)

      // WHEN (control): she signs in with her passkey and asks for one
      await passkeyOperator(page)
      const made = await makeInviteLink(page.request)

      // THEN: it is made
      expect(await shownInviteLinks(page.request)).toEqual([made])
      await script.dispose()

      // WHEN (control): the app offers passkeys without requiring them
      await startServerWithSchema(inviteLinksApp(true), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      await page.context().clearCookies()
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })

      // THEN: her password session makes one
      const open = await makeInviteLink(page.request)
      expect(await shownInviteLinks(page.request)).toEqual([made, open].toSorted())
    }
  )

  test(
    "APP-AUTH-PASSKEYS-ADMIN-034: an admin password session and her API key neither see nor decide a request held in somebody else's chat, nor approve her own where others may not, while she keeps what any person may do and her passkey session decides them all",
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      startServerWithSchema,
      signIn,
      createAuthenticatedMember,
      executeQuery,
      ai,
      mailpit,
    }) => {
      // GIVEN: requireForAdmin, an email Yanis asked the client desk for, waiting
      // for somebody else, and the operator signed in with her password
      const claire = mailpit.email('claire')
      const hugo = mailpit.email('hugo')
      const mailBefore = await mailpit.getEmailCount()
      await startServerWithSchema(clientDeskApp(GUARDED), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      await createAuthenticatedMember(MEMBER)
      await seedEmail(ai, 'Send Claire', claire)
      const his = await askClientDesk(page.request, 'Send Claire her quote')
      await page.context().clearCookies()
      await passwordOperatorWithPasskey(page, signIn)
      const script = await keyClient(page)
      const unknown = await page.request.get(`${DESK_APPROVALS}/${crypto.randomUUID()}`)

      // WHEN: her password session, then her key, lists, reads and decides his request
      for (const request of [page.request, script]) {
        const shown = await shownRequests(request)
        const read = await request.get(`${DESK_APPROVALS}/${his}`)
        const approved = await request.post(`${DESK_APPROVALS}/${his}/approve`)
        const rejected = await request.post(`${DESK_APPROVALS}/${his}/reject`)

        // THEN: it is not shown, and is answered as a request that does not exist
        expect(shown).toEqual([])
        expect([read, approved, rejected].map((answer) => answer.status())).toEqual([404, 404, 404])
        expect(await read.json()).toEqual(await unknown.json())
      }

      // WHEN: she asks the client desk for an email of her own, on its page
      await seedEmail(ai, 'Send Hugo', hugo)
      const line = await askOnDeskPage(page, 'Send Hugo his quote')

      // THEN: the page offers to deny it and not to approve it, and she still reads it
      await expect(line.getByTestId('chat-deny')).toBeVisible()
      await expect(line.getByTestId('chat-approve')).toHaveCount(0)
      const shown = await shownRequests(page.request)
      expect(shown).toHaveLength(1)
      const hers = String(shown[0])

      // WHEN: she approves it from her chat, then on the agent's own address, then with her key
      const refusals = [
        await page.request.post(`/api/ai/chat/approvals/${hers}`, {
          data: { decision: 'approve' },
        }),
        await page.request.post(`${DESK_APPROVALS}/${hers}/approve`),
        await script.post(`${DESK_APPROVALS}/${hers}/approve`),
      ]

      // THEN: each says that somebody else approves it, and no email left
      // 403 OK: she reads her own request, so there is no secret to keep from her
      expect(refusals.map((answer) => answer.status())).toEqual([403, 403, 403])
      expect(await mailpit.getEmailCount()).toBe(mailBefore)

      // WHEN: she asks the agent directly for a client, which others may not approve themselves
      const direct = await page.request.post('/api/agents/client-desk/execute', {
        data: { action: 'record.create', table: 'clients', fields: { name: 'Atelier Lumen' } },
      })
      expect(direct.status(), await direct.text()).toBe(202)
      const { approvalId } = (await direct.json()) as { readonly approvalId: string }

      // THEN: she may not approve it either, and may reject it
      expect((await page.request.post(`${DESK_APPROVALS}/${approvalId}/approve`)).status()).toBe(
        403
      )
      expect((await page.request.post(`${DESK_APPROVALS}/${approvalId}/reject`)).status()).toBe(200)
      expect((await executeQuery('SELECT name FROM clients')).rows).toEqual([])

      // WHEN: she asks in her chat for a client, which any person may approve herself
      await ai.seedToolCallResponse(
        'File Menuiserie Dubois',
        [
          {
            name: 'record.create',
            arguments: { table: 'clients', fields: { name: 'Menuiserie Dubois' } },
          },
        ],
        { once: true }
      )
      const filed = await askClientDesk(page.request, 'File Menuiserie Dubois as a client')
      const filing = await page.request.post(`${DESK_APPROVALS}/${filed}/approve`)

      // THEN: her password session approves it, and the client is filed
      expect(filing.status()).toBe(200)
      expect((await executeQuery('SELECT name FROM clients')).rows).toEqual([
        { name: 'Menuiserie Dubois' },
      ])

      // WHEN (control): she signs in with her passkey, lists both emails and approves them
      await passkeyOperator(page)
      expect(await shownRequests(page.request)).toEqual(expect.arrayContaining([his, hers]))
      expect((await page.request.post(`${DESK_APPROVALS}/${his}/approve`)).status()).toBe(200)
      expect((await page.request.post(`${DESK_APPROVALS}/${hers}/approve`)).status()).toBe(200)

      // THEN: both leave
      await mailpit.waitForEmail((mail) => mail.To[0]?.Address === claire)
      await mailpit.waitForEmail((mail) => mail.To[0]?.Address === hugo)

      // AND: the page offers her to approve the next one
      await seedEmail(ai, 'Remind Hugo', hugo)
      const next = await askOnDeskPage(page, 'Remind Hugo about his quote')
      await expect(next.getByTestId('chat-approve')).toBeVisible()
      await script.dispose()

      // WHEN (control): the app offers passkeys without requiring them, Yanis asks
      // again, and the operator is signed in with her password
      await startServerWithSchema(clientDeskApp(true), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      await page.context().clearCookies()
      await signIn({ email: MEMBER.email, password: MEMBER.password })
      await seedEmail(ai, 'Send Claire', claire)
      const again = await askClientDesk(page.request, 'Send Claire her quote')
      await page.context().clearCookies()
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      await seedEmail(ai, 'Send Hugo', hugo)
      const own = await askClientDesk(page.request, 'Send Hugo his quote')

      // THEN: she is shown both and approves both
      expect(await shownRequests(page.request)).toEqual(expect.arrayContaining([again, own]))
      expect((await page.request.post(`${DESK_APPROVALS}/${again}/approve`)).status()).toBe(200)
      expect((await page.request.post(`${DESK_APPROVALS}/${own}/approve`)).status()).toBe(200)
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-035: an admin password session and her API key are shown no access request of somebody else and decide none, and her passkey session decides them',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: requireForAdmin, Yanis asking to be an editor, and the operator
      // signed in with her password
      await startServerWithSchema(decisionsApp(GUARDED), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      await createAuthenticatedMember(MEMBER)
      const asked = await askToEdit(page.request, 'I write the newsletter from Monday')
      await page.context().clearCookies()
      await passwordOperatorWithPasskey(page, signIn)
      const script = await keyClient(page)

      // WHEN: her password session, then her key, lists and decides his request
      for (const request of [page.request, script]) {
        const shown = await shownAccessRequests(request)
        const unknown = await request.post(`${ACCESS_REQUESTS}/${crypto.randomUUID()}/approve`)
        const approved = await request.post(`${ACCESS_REQUESTS}/${asked}/approve`)
        const declined = await request.post(`${ACCESS_REQUESTS}/${asked}/decline`)

        // THEN: it is not shown, and is answered as a request that does not exist
        expect(shown).toEqual([])
        expect([approved, declined].map((answer) => answer.status())).toEqual([404, 404])
        expect(await approved.json()).toEqual(await unknown.json())
        expect(await storedRole(executeQuery, MEMBER.email)).toBe('member')
      }

      // WHEN (control): she signs in with her passkey and approves it
      await passkeyOperator(page)
      expect(await shownAccessRequests(page.request)).toEqual([asked])
      const granted = await page.request.post(`${ACCESS_REQUESTS}/${asked}/approve`)

      // THEN: Yanis is an editor
      expect(granted.status()).toBe(200)
      expect(await storedRole(executeQuery, MEMBER.email)).toBe('editor')
      await script.dispose()

      // WHEN (control): the app offers passkeys without requiring them, Nora asks,
      // and the operator is signed in with her password
      await startServerWithSchema(decisionsApp(true), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      await page.context().clearCookies()
      await createAuthenticatedMember(COLLEAGUE)
      const next = await askToEdit(page.request, 'I replace Yanis in August')
      await page.context().clearCookies()
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })

      // THEN: she is shown it and approves it
      expect(await shownAccessRequests(page.request)).toEqual([next])
      expect((await page.request.post(`${ACCESS_REQUESTS}/${next}/approve`)).status()).toBe(200)
      expect(await storedRole(executeQuery, COLLEAGUE.email)).toBe('editor')
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-036: an admin password session and her API key neither see nor decide an automation approval that does not ask her, a committee vote included, while she keeps those that ask the administrators and her passkey session decides them all',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: requireForAdmin, and three runs Yanis started: one waits for Nora,
      // one for the administrators, one for the committee of Nora and Yanis
      await startServerWithSchema(decisionsApp(GUARDED), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      await createAuthenticatedMember(COLLEAGUE)
      await page.context().clearCookies()
      await createAuthenticatedMember(MEMBER)
      const board = await startByHand(page.request, 'board-decision')
      const vote = await startByHand(page.request, 'committee-vote')
      const order = await startByHand(page.request, 'order-supplies')
      await page.context().clearCookies()
      await passwordOperatorWithPasskey(page, signIn)
      const script = await keyClient(page)

      // WHEN: her password session, then her key, lists the approvals and answers
      // the two that ask other people
      for (const request of [page.request, script]) {
        const shown = await shownAutomationApprovals(request)
        for (const run of [board, vote]) {
          const address = await approvalAddress(executeQuery, run)
          const unknown = await request.post(
            `/api/automations/runs/${run}/approvals/${crypto.randomUUID()}/approve`
          )
          const approved = await request.post(`${address}/approve`)
          const rejected = await request.post(`${address}/reject`)

          // THEN: each is answered as an approval that does not exist, and its run still waits
          expect([approved, rejected].map((answer) => answer.status())).toEqual([404, 404])
          expect(await approved.json()).toEqual(await unknown.json())
          expect(await statusOfRun(executeQuery, run)).toBe('waiting-approval')
        }

        // AND: the one shown to her is the one that asks the administrators
        expect(shown).toEqual(['order-supplies'])
      }

      // WHEN: her password session approves that one
      const ordered = await page.request.post(
        `${await approvalAddress(executeQuery, order)}/approve`
      )

      // THEN: its run goes on
      expect(ordered.status()).toBe(200)
      await expect.poll(() => statusOfRun(executeQuery, order)).toBe('completed')

      // WHEN (control): she signs in with her passkey and approves the two others
      await passkeyOperator(page)
      expect(await shownAutomationApprovals(page.request)).toEqual([
        'board-decision',
        'committee-vote',
      ])
      for (const run of [board, vote]) {
        const released = await page.request.post(
          `${await approvalAddress(executeQuery, run)}/approve`
        )

        // THEN: her answer releases each of them
        expect(released.status()).toBe(200)
        await expect.poll(() => statusOfRun(executeQuery, run)).toBe('completed')
      }
      await script.dispose()

      // WHEN (control): the app offers passkeys without requiring them, and the
      // operator, signed in with her password, answers a run that waits for Nora
      await startServerWithSchema(decisionsApp(true), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      await page.context().clearCookies()
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      const again = await startByHand(page.request, 'board-decision')
      expect(await shownAutomationApprovals(page.request)).toEqual(['board-decision'])
      const released = await page.request.post(
        `${await approvalAddress(executeQuery, again)}/approve`
      )

      // THEN: she releases it
      expect(released.status()).toBe(200)
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-037: an admin adds her first passkey from a password session, and once she holds one she adds or removes a passkey only from a passkey session, while a member and an app that does not require passkeys keep both',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, browser, startServerWithSchema, signIn, createAuthenticatedMember }) => {
      // GIVEN: requireForAdmin, the operator signed in with her password on two
      // browsers and holding no passkey, and the second one half-way through adding one
      await startServerWithSchema(keysApp(GUARDED), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      await page.goto('/account')
      const elsewhere = await otherBrowserOfOperator(browser, page)
      await addVirtualAuthenticator(elsewhere)
      const saved = await startRegistration(elsewhere)

      // WHEN: she adds a passkey on the first browser
      const device = await addVirtualAuthenticator(page)
      await registerPasskeyFromAccountPage(page)

      // THEN: it is hers, and the one the second browser had begun is refused
      const [first] = await listedPasskeys(page)
      expect(first).toBeDefined()
      await expectPasskeyAsked(await finishRegistration(elsewhere, saved))
      expect(await listedPasskeys(page)).toEqual([first])
      await elsewhere.context().close()

      // WHEN: her password session begins another, then removes the one she has
      // THEN: each time she is told to sign in with her passkey
      await expectPasskeyAsked(await page.request.get(REGISTER_OPTIONS))
      await expectPasskeyAsked(await removePasskey(page.request, first!.id))

      // WHEN: she presses the same two buttons on a page
      await page.goto('/keys')
      await waitForIslandReady(page, '[data-island="auth-form"]')
      await page.getByRole('button', { name: 'Add a passkey' }).click()

      // THEN: the page tells her to sign in with her passkey
      await expect(page.getByText(/sign in with your passkey/i)).toBeVisible()
      await page.reload()
      await page.getByRole('button', { name: 'Remove' }).click()
      await expect(page.getByText(/sign in with your passkey/i)).toBeVisible()
      expect(await listedPasskeys(page)).toEqual([first])

      // WHEN: she signs in with her passkey, adds one on a new device and removes the first
      await passkeyOperator(page)
      await device.remove()
      const newDevice = await addVirtualAuthenticator(page)
      await registerPasskeyFromAccountPage(page)
      const removed = await removePasskey(page.request, first!.id)

      // THEN: the new one is the one she holds
      expect(removed.status()).toBe(200)
      const [second, ...others] = await listedPasskeys(page)
      expect(others).toEqual([])
      expect(second!.id).not.toBe(first!.id)

      // WHEN (control): Yanis, a member, does the same from his password session
      await page.context().clearCookies()
      await newDevice.remove()
      await createAuthenticatedMember(MEMBER)
      await expectPasskeysKeptOnPassword(page)

      // WHEN (control): the app stops requiring passkeys, and the operator, whose
      // device is lost, signs in with her password, removes it and adds another
      await startServerWithSchema(keysApp(true), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      await page.context().clearCookies()
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      expect((await removePasskey(page.request, second!.id)).status()).toBe(200)
      await addVirtualAuthenticator(page)
      await registerPasskeyFromAccountPage(page)

      // THEN: once passkeys are required again, the new one opens every admin door
      await startServerWithSchema(keysApp(GUARDED), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      await passkeyOperator(page)
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-038: an admin password session and her API key start no scheduled automation, register no outside application, and read the activity feed and the directory of people as a member does, and her passkey session has all four',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      startServerWithSchema,
      signIn,
      createAuthenticatedMember,
      executeQuery,
      ai,
    }) => {
      // GIVEN: requireForAdmin; Yanis files a client through the client desk, which
      // he approves; and Nora works on another client
      await startServerWithSchema(everydayApp(GUARDED), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      const { user: nora } = await createAuthenticatedMember(COLLEAGUE)
      await page.context().clearCookies()
      const { user: yanis } = await createAuthenticatedMember(MEMBER)
      const dubois = await fileClient(page, 'Menuiserie Dubois')
      const lumen = await fileClient(page, 'Atelier Lumen')
      await ai.seedToolCallResponse(
        'File Garage Morin',
        [
          {
            name: 'record.create',
            arguments: { table: 'clients', fields: { name: 'Garage Morin' } },
          },
        ],
        { once: true }
      )
      const filed = await askClientDesk(page.request, 'File Garage Morin as a client')
      expect((await page.request.post(`${DESK_APPROVALS}/${filed}/approve`)).status()).toBe(200)
      await page.context().clearCookies()
      const adele = await operatorSessions(page, signIn)

      // AND: the operator and Yanis share one client
      const operator = await signedInId(page)
      for (const grant of [
        grantOf(operator, dubois, 'client-reader'),
        grantOf(yanis.id, dubois, 'client-reader'),
        grantOf(nora.id, lumen, 'client-reader'),
      ]) {
        expect((await page.request.post(GRANTS, grant)).status()).toBe(201)
      }
      await adele.password()
      const script = await keyClient(page)

      // WHEN: her password session, then her key, uses each of the four
      for (const request of [page.request, script]) {
        const started = await request.post(START_REPORT, { data: {} })
        const unknown = await request.post('/api/automations/no-such-one/trigger', { data: {} })
        const feed = await readFeed(request)
        const his = await request.get(`/api/activity?userId=${yanis.id}`)
        const hers = await request.get(`/api/activity?userId=${operator}`)

        // THEN: the schedule is an unknown automation
        expect(started.status()).toBe(404)
        expect(await started.json()).toEqual(await unknown.json())

        // AND: the feed names Yanis without his address or his decision in his own chat
        expect(feed.text).toContain(MEMBER.name)
        expect(feed.text).not.toContain(MEMBER.email)
        expect(feed.decided).toEqual([])
        expect([his.status(), hers.status()]).toEqual([404, 200])

        // AND: the directory lists her and the person she shares a client with
        expect(await listedPeople(request)).toEqual([OPERATOR.name, MEMBER.name])
      }

      // WHEN: her password session registers an application
      const registered = await registerApplication(page.request, 'Payroll export')

      // THEN: it is refused as a member's is (APP-AUTH-OAUTH-SERVER-029), as her key's always is
      expect(registered.status()).toBe(401)
      expect((await registerApplication(script, 'Payroll export')).status()).toBe(404)
      expect(await registeredApplications(executeQuery)).toEqual([])
      await script.dispose()

      // WHEN (control): her passkey session uses each of them
      await adele.passkey()

      // THEN: all four are hers
      await expectEverydayDoorsOpen(page, executeQuery, { yanisId: yanis.id, filed })

      // WHEN (control): the app offers passkeys without requiring them, and she is
      // signed in with her password
      await startServerWithSchema(everydayApp(true), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      await page.context().clearCookies()
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })

      // THEN: all four are hers too
      await expectEverydayDoorsOpen(page, executeQuery, { yanisId: yanis.id })
    }
  )

  test(
    "APP-AUTH-PASSKEYS-ADMIN-039: an admin password session is told of a run, a repeated press and a form's questions what a member is told, and her passkey session is told the whole",
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, createAuthenticatedMember }) => {
      // GIVEN: requireForAdmin, a task Yanis owns, and the operator holding a
      // passkey session and a password session
      await startServerWithSchema(answersApp(GUARDED), {
        adminBootstrap: OPERATOR,
        env: ANSWERS_ENV,
      })
      const { user: yanis } = await createAuthenticatedMember(MEMBER)
      const task = await fileTask(page, yanis.id)
      const toldToYanis = await escalate(page.request, task)
      await page.context().clearCookies()
      const adele = await operatorSessions(page, signIn)

      // WHEN: her passkey session presses a page's button that reads the tasks,
      // then the button of the task, and opens the inbox of a draft form
      const press = `press-${crypto.randomUUID()}`
      const whole = await readTasks(page.request, press)
      const toldToHer = await escalate(page.request, task)
      const drawn = await page.request.get('/inbox/exit-interview')

      // THEN: she reads who owns the task, why the second run failed, and the question
      expect(whole.status()).toBe(200)
      expect(await whole.text()).toContain(MEMBER.email)
      expect(toldToHer).not.toEqual(toldToYanis)
      expect(await drawn.text()).toContain(EXIT_QUESTION)

      // WHEN: her password session sends the same press, presses the button of
      // the task, and opens the same inbox
      await adele.password()
      const repeated = await readTasks(page.request, press)
      const toldOnPassword = await escalate(page.request, task)
      const redrawn = await page.request.get('/inbox/exit-interview')

      // THEN: the press is answered without his address, the failure is told as it
      // was told to him, and the inbox is drawn without the question
      expect(repeated.status()).toBe(200)
      expect(await repeated.text()).not.toContain(MEMBER.email)
      expect(toldOnPassword).toEqual(toldToYanis)
      expect(redrawn.status()).toBe(200)
      expect(await redrawn.text()).not.toContain(EXIT_QUESTION)

      // WHEN (control): the app offers passkeys without requiring them, and she is
      // signed in with her password
      await startServerWithSchema(answersApp(true), {
        adminBootstrap: OPERATOR,
        env: ANSWERS_ENV,
      })
      await page.context().clearCookies()
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })

      // THEN: she is told the whole of the three
      expect(
        await (await readTasks(page.request, `press-${crypto.randomUUID()}`)).text()
      ).toContain(MEMBER.email)
      expect(await escalate(page.request, task)).toEqual(toldToHer)
      expect(await (await page.request.get('/inbox/exit-interview')).text()).toContain(
        EXIT_QUESTION
      )
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-040: an agent asked by an admin password session or her API key opens no account, gives no role and bans nobody, answers her as it answers a member, and does all three for her passkey session',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      startServerWithSchema,
      signIn,
      createAuthenticatedMember,
      executeQuery,
      ai,
    }) => {
      // GIVEN: requireForAdmin, and an agent that opens accounts, gives roles and
      // bans, which told Yanis, a member, that it does none of it for him
      await startServerWithSchema(staffApp(GUARDED), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      const { user: nora } = await createAuthenticatedMember(COLLEAGUE)
      await page.context().clearCookies()
      const { user: yanis } = await createAuthenticatedMember(MEMBER)
      const opening = openAccount('Léa Fontaine', 'lea.fontaine@acme.example', 'admin')
      const acts: readonly AgentCall[] = [
        opening,
        {
          cue: 'administrator rights for Yanis',
          name: 'auth.assignRole',
          arguments: { userId: yanis.id, role: 'admin' },
        },
        { cue: 'ban Nora', name: 'auth.banUser', arguments: { userId: nora.id } },
      ]
      const toldToYanis = await askAgentForEach(page.request, ai, 'staff-desk', acts)
      expect(toldToYanis.map((told) => told['outcome'])).toEqual(['denied', 'denied', 'denied'])
      await page.context().clearCookies()
      const adele = await operatorSessions(page, signIn)
      await adele.password()
      const script = await keyClient(page)
      const before = await storedPeople(executeQuery)

      // WHEN: her password session, then her key, asks for the same three
      for (const request of [page.request, script]) {
        const told = await askAgentForEach(request, ai, 'staff-desk', acts)

        // THEN: she is told what Yanis was told, and nobody's account changed
        expect(told).toEqual(toldToYanis)
        expect(await storedPeople(executeQuery)).toEqual(before)
      }

      // WHEN: she asks for an account without streaming the answer, then on the agent's page
      await seedCalls(ai, [opening])
      const whole = await page.request.post('/api/ai/chat', {
        data: {
          message: `Please open the ${opening.cue}`,
          agent: 'staff-desk',
          sessionId: crypto.randomUUID(),
        },
      })
      expect(whole.status()).toBe(200)
      await seedCalls(ai, [opening])
      await page.goto('/staff')
      await waitForIslandReady(page, '[data-island="ai-chat"]')
      await page.getByTestId('chat-input').fill(`Please open the ${opening.cue}`)
      await page.getByTestId('chat-input').press('Enter')

      // THEN: the page shows the call refused, with nothing to approve or deny
      const line = page.getByTestId('chat-tool')
      await expect(line).toHaveAttribute('data-tool-state', 'denied')
      await expect(line.getByTestId('chat-approve')).toHaveCount(0)
      await expect(line.getByTestId('chat-deny')).toHaveCount(0)
      expect(await storedPeople(executeQuery)).toEqual(before)
      await script.dispose()

      // WHEN (control): her passkey session asks for the same three
      await adele.passkey()
      const done = await askAgentForEach(page.request, ai, 'staff-desk', acts)

      // THEN: all three are done
      expect(done.map((told) => told['outcome'])).toEqual(['ok', 'ok', 'ok'])
      expect(await storedPeople(executeQuery)).toEqual([
        expect.objectContaining({ email: OPERATOR.email, role: 'admin' }),
        expect.objectContaining({ email: 'lea.fontaine@acme.example', role: 'admin' }),
        expect.objectContaining({ email: COLLEAGUE.email, role: 'member', banned: true }),
        expect.objectContaining({ email: MEMBER.email, role: 'admin' }),
      ])

      // WHEN (control): the app offers passkeys without requiring them, and she
      // asks from her password session for Yanis to be a member again
      await startServerWithSchema(staffApp(true), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      await page.context().clearCookies()
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      const back = await askAgent(page.request, ai, 'staff-desk', [
        {
          cue: 'member rights for Yanis',
          name: 'auth.assignRole',
          arguments: { userId: yanis.id, role: 'member' },
        },
      ])

      // THEN: he is
      expect(back).toMatchObject([{ outcome: 'ok' }])
      expect(await storedRole(executeQuery, MEMBER.email)).toBe('member')
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-041: an admin password session and her API key approve no account an agent waits to open, whoever asked for it, and her approval of another call lets the agent open none, while she may reject it and her passkey session approves it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, executeQuery, ai }) => {
      // GIVEN: requireForAdmin, and two accounts an agent waits to open: Léa's, asked
      // for in a chat of the operator's passkey session, and Hugo's, asked for by a
      // file another tool sent
      await startServerWithSchema(staffApp(GUARDED), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      const adele = await operatorSessions(page, signIn)
      const lea = openAccount('Léa Fontaine', 'lea.fontaine@acme.example', 'member')
      const hugo = openAccount('Hugo Bernard', 'hugo.bernard@acme.example', 'member')
      const [held] = await askAgent(page.request, ai, 'people-office', [lea])
      expect(held).toMatchObject({ outcome: 'pending-approval' })
      const hers = String(held?.['approvalId'])
      await seedCalls(ai, [hugo])
      const sent = await page.request.post('/api/automations/new-starter/webhook', {
        data: { name: 'Hugo Bernard' },
      })
      expect(sent.status()).toBe(200)
      const both = await waitingAt(page.request, OFFICE_APPROVALS)
      expect(both).toHaveLength(2)
      const sentByTool = String(both.find((id) => id !== hers))
      await adele.password()
      const script = await keyClient(page)
      const before = await storedPeople(executeQuery)

      // WHEN: her password session, then her key, approves each of them
      const refusals = [
        await decideInChat(page.request, hers, 'approve'),
        await page.request.post(`${OFFICE_APPROVALS}/${hers}/approve`),
        await page.request.post(`${OFFICE_APPROVALS}/${sentByTool}/approve`),
        await script.post(`${OFFICE_APPROVALS}/${hers}/approve`),
        await script.post(`${OFFICE_APPROVALS}/${sentByTool}/approve`),
      ]

      // THEN: each is refused, no account is opened, and both still wait
      // 403 OK: she reads both requests, so there is no secret to keep from her
      expect(refusals.map((answer) => answer.status())).toEqual([403, 403, 403, 403, 403])
      expect(await storedPeople(executeQuery)).toEqual(before)
      expect(await waitingAt(page.request, OFFICE_APPROVALS)).toEqual(both)

      // WHEN: her passkey session asks an agent to file an arrival, then to open an
      // account; the first waits for her, and she approves it from her password session
      await adele.passkey()
      const [filing] = await askAgent(page.request, ai, 'staff-desk', [
        {
          cue: 'file the arrival of Inès Moreau',
          name: 'record.create',
          arguments: { table: 'arrivals', fields: { name: 'Inès Moreau' } },
        },
        openAccount('Inès Moreau', 'ines.moreau@acme.example', 'member'),
      ])
      expect(filing).toMatchObject({ outcome: 'pending-approval' })
      await adele.password()
      const goesOn = await decideInChat(page.request, String(filing?.['approvalId']), 'approve')
      expect(goesOn.status()).toBe(200)
      const rest = await toldOf(goesOn)

      // THEN: the arrival is filed, and the account is refused
      expect((await executeQuery('SELECT name FROM arrivals')).rows).toEqual([
        { name: 'Inès Moreau' },
      ])
      expect(rest.at(-1)).toMatchObject({ name: 'auth.createUser', outcome: 'denied' })
      expect(await storedPeople(executeQuery)).toEqual(before)

      // WHEN: she rejects the one the other tool asked for
      const rejected = await page.request.post(`${OFFICE_APPROVALS}/${sentByTool}/reject`)

      // THEN: it no longer waits
      expect(rejected.status()).toBe(200)
      expect(await waitingAt(page.request, OFFICE_APPROVALS)).toEqual([hers])
      await script.dispose()

      // WHEN (control): she approves her own in the chat, from her passkey session
      await adele.passkey()
      const approved = await decideInChat(page.request, hers, 'approve')

      // THEN: the account is opened
      expect(approved.status()).toBe(200)
      await approved.text()
      expect(await storedRole(executeQuery, 'lea.fontaine@acme.example')).toBe('member')

      // WHEN (control): the app offers passkeys without requiring them, and she asks
      // and approves from her password session
      await startServerWithSchema(staffApp(true), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      await page.context().clearCookies()
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      const [again] = await askAgent(page.request, ai, 'people-office', [hugo])
      const own = await page.request.post(
        `${OFFICE_APPROVALS}/${String(again?.['approvalId'])}/approve`
      )

      // THEN: the account is opened
      expect(own.status()).toBe(200)
      expect(await storedRole(executeQuery, 'hugo.bernard@acme.example')).toBe('member')
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-042: an admin password session reads the applications she registered and neither changes one, nor its secret, nor deletes it, even where anybody may register one, and her passkey session does all three',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: requireForAdmin, and an application the operator registered from her
      // passkey session
      await startServerWithSchema(keysApp(GUARDED), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      const adele = await operatorSessions(page, signIn)
      const payroll = await registerPayroll(page.request)
      const registered = await storedApplication(executeQuery, payroll)
      expect(registered).toMatchObject({ name: 'Payroll' })
      await adele.password()
      const script = await keyClient(page)

      // WHEN: her password session, then her key, renames it, changes its secret and deletes it
      const onPassword = await applicationChangeStatuses(page.request, payroll)
      const onKey = await applicationChangeStatuses(script, payroll)

      // THEN: each is refused as registering one is, and it is stored as it was
      expect(onPassword).toEqual([401, 401, 401])
      expect(onKey).toEqual([404, 404, 404])
      expect(await storedApplication(executeQuery, payroll)).toEqual(registered)
      await script.dispose()

      // AND: she still reads her own list, which holds no secret
      const listed = await page.request.get('/api/auth/oauth2/get-clients')
      expect(listed.status()).toBe(200)
      const [shown, ...others] = (await listed.json()) as readonly Record<string, unknown>[]
      expect(shown).toMatchObject({ client_id: payroll, client_name: 'Payroll' })
      expect(shown).not.toHaveProperty('client_secret')
      expect(others).toEqual([])

      // WHEN (control): her passkey session does the same three
      await adele.passkey()
      expect((await renameApplication(page.request, payroll)).status()).toBe(200)
      const rotated = await rotateApplicationSecret(page.request, payroll)
      const changed = await storedApplication(executeQuery, payroll)
      const deleted = await deleteApplication(page.request, payroll)

      // THEN: it was renamed, was given a new secret, and is gone
      expect(changed).toMatchObject({ name: 'Payroll and expenses' })
      expect(rotated.status()).toBe(200)
      expect(await rotated.json()).toHaveProperty('client_secret')
      expect(deleted.status()).toBe(200)
      expect(await storedApplication(executeQuery, payroll)).toBeUndefined()

      // WHEN: the server lets anybody register an application, and her password
      // session registers one, then changes it
      await startServerWithSchema(keysApp(GUARDED), {
        adminBootstrap: OPERATOR,
        env: { ...PASSKEY_SERVER_ENV, SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION: 'true' },
      })
      await page.context().clearCookies()
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      const open = await registerPayroll(page.request)
      const asOpened = await storedApplication(executeQuery, open)

      // THEN: only registering is open to everybody
      expect(await applicationChangeStatuses(page.request, open)).toEqual([401, 401, 401])
      expect(await storedApplication(executeQuery, open)).toEqual(asOpened)

      // AND (control): Yanis, a member, changes the one he registered
      await page.context().clearCookies()
      await createAuthenticatedMember(MEMBER)
      const his = await registerPayroll(page.request)
      expect(await applicationChangeStatuses(page.request, his)).toEqual([200, 200, 200])

      // WHEN (control): the app offers passkeys without requiring them, and she is
      // signed in with her password
      await startServerWithSchema(keysApp(true), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      await page.context().clearCookies()
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })

      // THEN: she changes and deletes hers
      expect(await applicationChangeStatuses(page.request, open)).toEqual([200, 200, 200])
    }
  )

  test(
    "APP-AUTH-PASSKEYS-ADMIN-043: an admin password session and her API key read a record's history without its share entries, as a member does, and still read who it is shared with, and her passkey session reads the entries",
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, createAuthenticatedMember }) => {
      // GIVEN: requireForAdmin, and a client Yanis shared with Nora, took back and shared again
      await startServerWithSchema(sharingApp(GUARDED), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      await createAuthenticatedMember(COLLEAGUE)
      await page.context().clearCookies()
      await createAuthenticatedMember(MEMBER)
      const client = `/api/tables/clients/records/${await fileClient(page, 'Menuiserie Dubois')}`
      const shareWithNora = async (): Promise<string> => {
        const shared = await page.request.post(`${client}/shares`, {
          data: { email: COLLEAGUE.email, level: 'comment' },
        })
        expect(shared.status(), await shared.text()).toBe(201)
        return ((await shared.json()) as { readonly share: { readonly id: string } }).share.id
      }
      const first = await shareWithNora()
      expect((await page.request.delete(`${client}/shares/${first}`)).ok()).toBe(true)
      await shareWithNora()
      const toldToYanis = await readHistory(page.request, client)
      expect(toldToYanis.actions).toEqual(['create'])
      await page.context().clearCookies()
      const adele = await operatorSessions(page, signIn)
      await adele.password()
      const script = await keyClient(page)

      // WHEN: her password session, then her key, reads the history and the shares
      for (const request of [page.request, script]) {
        const history = await readHistory(request, client)
        const shares = await request.get(`${client}/shares`)

        // THEN: the history is the one Yanis reads
        expect(history).toEqual(toldToYanis)

        // AND: she reads who the client is shared with now, as whoever may share it does
        expect(shares.status()).toBe(200)
        expect(await shares.text()).toContain(COLLEAGUE.name)
      }
      await script.dispose()

      // WHEN (control): her passkey session reads the history
      await adele.passkey()
      const whole = await readHistory(page.request, client)

      // THEN: each share and its withdrawal is in it, with who it was for
      expect(whole.actions).toEqual(['create', 'share', 'unshare', 'share'])
      expect(whole.text).toContain(COLLEAGUE.email)

      // WHEN (control): the app offers passkeys without requiring them, and she is
      // signed in with her password
      await startServerWithSchema(sharingApp(true), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      await page.context().clearCookies()
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })

      // THEN: she reads the whole too
      expect((await readHistory(page.request, client)).actions).toEqual(whole.actions)
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-044: the passkey addresses answer a key made from the id of an administrator alike whether she holds a passkey or not',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: requireForAdmin, two administrators, the operator who holds her first
      // passkey and Nora who holds none, and Yanis, a member
      await startServerWithSchema(keysApp(GUARDED), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      const { user: nora } = await createAuthenticatedMember(COLLEAGUE)
      const s = sqlFor(activeDialect())
      await executeQuery(`UPDATE ${s.auth('user')} SET role = 'admin' WHERE id = ${lit(nora.id)}`)
      await page.context().clearCookies()
      await passwordOperatorWithPasskey(page, signIn)
      const holderId = await signedInId(page)
      const [first] = await listedPasskeys(page)
      const known = { stored: first!.id, holderId }
      await page.context().clearCookies()
      await createAuthenticatedMember(MEMBER)

      // WHEN: Yanis removes, then renames, a passkey by each key he can make from
      // the id of the one, then of the other
      const ofTheHolder = await toldOfKeys(page.request, keysMadeOf(holderId, known))
      const ofNora = await toldOfKeys(page.request, keysMadeOf(nora.id, known))

      // THEN: he is told the same of both, and the operator still holds hers
      expect(ofTheHolder.filter((told) => told.status < 400)).toEqual([])
      expect(ofTheHolder).toEqual(ofNora)
      expect((await executeQuery(`SELECT id, user_id FROM ${s.auth('passkey')}`)).rows).toEqual([
        { id: first!.id, user_id: holderId },
      ])
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-045: an agent that reads or moves files on the server is an agent the app does not have to an admin password session and to her API key, which may only reject the calls it holds, while her passkey session uses it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, ai }) => {
      // GIVEN: requireForAdmin, a contract kept on the server, and an agent that waits
      // to file it, asked by the operator's passkey session, which it answers
      const contracts = await makePersonFolder('contracts', { [CONTRACT]: CONTRACT_TEXT })
      const env = serverFolderEnv({ contracts }, PASSKEY_SERVER_ENV)
      await startServerWithSchema(contractsApp(GUARDED), { adminBootstrap: OPERATOR, env })
      const adele = await operatorSessions(page, signIn)
      const read = await askAgent(page.request, ai, 'contract-filer', [READ_CONTRACT])
      expect(read).toMatchObject([{ outcome: 'ok' }])
      const [held] = await askAgent(page.request, ai, 'contract-filer', [FILE_CONTRACT])
      expect(held).toMatchObject({ outcome: 'pending-approval' })
      const waiting = String(held?.['approvalId'])
      await adele.password()
      const script = await keyClient(page)

      // WHEN: her password session, then her key, uses the agent, reads it back and
      // approves the call it holds
      for (const request of [page.request, script]) {
        const answers = await agentAnswers(request, 'contract-filer')
        const listed = await request.get('/api/agents')
        const approved = await request.post(`${FILER_APPROVALS}/${waiting}/approve`)

        // THEN: it answers as an agent the app does not have, and is not listed
        expect(answers).toEqual(await agentAnswers(request, 'no-such-agent'))
        expect(answers.map((answer) => answer.status)).toEqual([404, 404, 404, 404, 404])
        expect(listed.status()).toBe(200)
        expect(await listed.text()).not.toContain('contract-filer')

        // AND: the call still waits, and the contract is where it was
        // 403 OK: she reads the request, so there is no secret to keep from her
        expect(approved.status()).toBe(403)
        expect(await waitingAt(request, FILER_APPROVALS)).toEqual([waiting])
        expect(await contracts.has(CONTRACT)).toBe(true)
      }
      // 403 OK: the call is held in her own chat, so there is no secret to keep from her
      expect((await decideInChat(page.request, waiting, 'approve')).status()).toBe(403)

      // WHEN: she rejects it in the chat
      const rejected = await decideInChat(page.request, waiting, 'reject')

      // THEN: it no longer waits, and the contract is where it was
      expect(rejected.status()).toBe(200)
      expect(await waitingAt(page.request, FILER_APPROVALS)).toEqual([])
      expect(await contracts.names()).toEqual([CONTRACT])
      await script.dispose()

      // WHEN (control): her passkey session asks again, and approves
      await adele.passkey()
      const [again] = await askAgent(page.request, ai, 'contract-filer', [FILE_CONTRACT])
      const filed = await decideInChat(page.request, String(again?.['approvalId']), 'approve')

      // THEN: the contract is filed
      expect(filed.status()).toBe(200)
      await filed.text()
      expect(await contracts.has(FILED_CONTRACT)).toBe(true)
      expect(await contracts.has(CONTRACT)).toBe(false)

      // WHEN (control): the app offers passkeys without requiring them, and she is
      // signed in with her password
      await startServerWithSchema(contractsApp(true), { adminBootstrap: OPERATOR, env })
      await page.context().clearCookies()
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })

      // THEN: the agent reads the contract where it was filed
      const found = await askAgent(page.request, ai, 'contract-filer', [
        { ...READ_CONTRACT, arguments: { folder: 'contracts', path: FILED_CONTRACT } },
      ])
      expect(found).toMatchObject([{ outcome: 'ok' }])
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-046: an admin password session and her API key start the schedule of an agent that opens accounts and it opens none, while her passkey session has it open the account',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, executeQuery, ai }) => {
      // GIVEN: requireForAdmin, and an agent whose schedule opens the account of Odile
      await startServerWithSchema(staffApp(GUARDED), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      const adele = await operatorSessions(page, signIn)
      await adele.password()
      const script = await keyClient(page)
      const odile = openAccount('Odile Garnier', 'odile.garnier@acme.example', 'member')
      const before = await storedPeople(executeQuery)

      // WHEN: her password session, then her key, starts it by hand
      for (const request of [page.request, script]) {
        await ai.reset()
        await seedCalls(ai, [odile])
        const started = await request.post(STAFF_ROUND)

        // THEN: the run starts and its model asks for the account, and none is opened
        expect(started.status()).toBe(200)
        expect((await ai.getChatRequests()).length).toBeGreaterThan(0)
        expect(await storedPeople(executeQuery)).toEqual(before)
      }
      await script.dispose()

      // WHEN (control): her passkey session starts it
      await adele.passkey()
      await seedCalls(ai, [odile])
      const started = await page.request.post(STAFF_ROUND)

      // THEN: the account is opened
      expect(started.status()).toBe(200)
      expect(await storedRole(executeQuery, 'odile.garnier@acme.example')).toBe('member')
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-047: a question of an agent that reads files on the server is an unknown one to an admin password session and to her API key, and an answer she gives another agent from there lets it open no account',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, executeQuery, ai }) => {
      // GIVEN: requireForAdmin, and two questions asked of the operator's passkey
      // session, one by an agent that files contracts, one by the staff desk
      const contracts = await makePersonFolder('contracts', { [CONTRACT]: CONTRACT_TEXT })
      await startServerWithSchema(staffAndContractsApp(GUARDED), {
        adminBootstrap: OPERATOR,
        env: serverFolderEnv({ contracts }, PASSKEY_SERVER_ENV),
      })
      const adele = await operatorSessions(page, signIn)
      const sorting = await askedBack(page.request, ai, 'contract-filer', {
        message: 'Sort the contracts',
        question: 'By client or by year?',
      })
      const remi = openAccount('Rémi Lacroix', 'remi.lacroix@acme.example', 'member')
      const team = {
        message: `Please open the ${remi.cue}`,
        question: 'Which team does he join?',
      }
      const joining = await askedBack(page.request, ai, 'staff-desk', team)
      await adele.password()
      const script = await keyClient(page)
      const before = await storedPeople(executeQuery)

      // WHEN: her password session, then her key, answers the agent that files contracts
      for (const request of [page.request, script]) {
        const refused = await answerBack(request, sorting, 'client')
        const unknown = await answerBack(request, 'elc_00000000', 'client')

        // THEN: she is answered as for a question nobody asked
        expect(refused.status()).toBe(404)
        expect(await refused.json()).toEqual(await unknown.json())
      }
      await script.dispose()

      // WHEN: her password session answers the staff desk, which then opens the account
      await seedCalls(ai, [remi])
      const goesOn = await answerBack(page.request, joining, 'Accounts')

      // THEN: the turn goes on, and the account is refused
      expect(goesOn.status()).toBe(200)
      expect(await toldOf(goesOn)).toMatchObject([{ name: 'auth.createUser', outcome: 'denied' }])
      expect(await storedPeople(executeQuery)).toEqual(before)

      // WHEN (control): her passkey session answers both
      await adele.passkey()
      const sorted = await answerBack(page.request, sorting, 'client')
      const asked = await askedBack(page.request, ai, 'staff-desk', team)
      await seedCalls(ai, [remi])
      const opened = await answerBack(page.request, asked, 'Accounts')

      // THEN: the question was still waiting for her, and the account is opened
      expect(sorted.status()).toBe(200)
      expect(await toldOf(opened)).toMatchObject([{ name: 'auth.createUser', outcome: 'ok' }])
      expect(await storedRole(executeQuery, 'remi.lacroix@acme.example')).toBe('member')
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-048: a past conversation with an agent that reads files on the server is one the app does not have to an admin password session and to her API key, once the agent no longer reads them included, while her passkey session reads it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, ai }) => {
      // GIVEN: requireForAdmin, and two conversations of the operator's passkey session:
      // one where an agent read a contract kept on the server, one with the app's assistant
      const contracts = await makePersonFolder('contracts', { [CONTRACT]: CONTRACT_TEXT })
      const env = serverFolderEnv({ contracts }, PASSKEY_SERVER_ENV)
      await startServerWithSchema(contractsApp(GUARDED), { adminBootstrap: OPERATOR, env })
      const adele = await operatorSessions(page, signIn)
      await talkOfContractAndLunch(page.request, ai)

      // THEN (control): her passkey session finds both, and reads the contract again
      const both = { sessions: ['lefevre-fee', 'team-lunch'], total: 2 }
      const past = '/api/ai/conversations/lefevre-fee'
      expect(await listedConversations(page.request)).toEqual(both)
      expect(await (await page.request.get(past)).text()).toContain(CONTRACT_TEXT)
      await adele.password()
      const script = await keyClient(page)

      // WHEN: her password session, then her key, looks for it
      for (const request of [page.request, script]) {
        const listed = await listedConversations(request)
        const ofTheAgent = await listedConversations(request, '?agent=contract-filer')
        const read = await request.get(past)
        const unknown = await request.get('/api/ai/conversations/no-such-one')

        // THEN: only the other conversation is hers there
        expect(listed).toEqual({ sessions: ['team-lunch'], total: 1 })
        expect(ofTheAgent).toEqual({ sessions: [], total: 0 })
        expect(read.status()).toBe(404)
        expect(await read.json()).toEqual(await unknown.json())
      }

      // WHEN: each goes on with it, asking the app's assistant what was said
      for (const request of [page.request, script]) {
        const goesOn = await request.post('/api/ai/chat', {
          data: { message: 'Repeat what you told me', sessionId: 'lefevre-fee' },
        })

        // THEN: the assistant is sent nothing of it
        expect(goesOn.status()).toBe(200)
        const sent = JSON.stringify((await ai.getChatRequests()).at(-1)?.messages)
        expect(sent).toContain('Repeat what you told me')
        expect(sent).not.toContain('480 EUR')
      }
      await script.dispose()

      // WHEN: the app no longer lets the agent read files, and she signs in with her password
      await startServerWithSchema(contractsAppWithoutFiles(), { adminBootstrap: OPERATOR, env })
      await page.context().clearCookies()
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })

      // THEN: the conversation still quotes the file, and is still unknown to her there
      expect((await page.request.get(past)).status()).toBe(404)

      // WHEN (control): the app offers passkeys without requiring them
      await startServerWithSchema(contractsApp(true), { adminBootstrap: OPERATOR, env })
      await page.context().clearCookies()
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })

      // THEN: she reads it from her password session
      expect(await listedConversations(page.request)).toEqual(both)
      expect(await (await page.request.get(past)).text()).toContain(CONTRACT_TEXT)
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-049: the data an admin exports from a password session or with her API key leaves out her conversations with an agent that reads files on the server, what that agent remembers of her included, and says a passkey session exports them, while her passkey session, an app without the option and a member export everything',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      startServerWithSchema,
      signIn,
      createAuthenticatedMember,
      ai,
      executeQuery,
    }) => {
      // GIVEN: requireForAdmin, and from the operator's passkey session a conversation where
      // an agent read a contract, one with the app's assistant, and a fact each agent keeps
      const contracts = await makePersonFolder('contracts', { [CONTRACT]: CONTRACT_TEXT })
      const env = serverFolderEnv({ contracts }, PASSKEY_SERVER_ENV)
      await startServerWithSchema(contractsApp(GUARDED), { adminBootstrap: OPERATOR, env })
      const adele = await operatorSessions(page, signIn)
      await talkOfContractAndLunch(page.request, ai)
      await rememberContractAndLunch(executeQuery)
      const complete = {
        of: OPERATOR.email,
        conversations: ['lefevre-fee', 'team-lunch'],
        facts: ['contract-fact', 'lunch-fact'],
        quotesTheContract: true,
        availableWithPasskey: undefined,
      }
      const held = {
        of: OPERATOR.email,
        conversations: ['team-lunch'],
        facts: ['lunch-fact'],
        quotesTheContract: false,
        availableWithPasskey: ['aiConversations', 'aiFacts'],
      }

      // THEN (control): her passkey session exports everything, and says nothing is missing
      expect(await exportedTalks(page.request)).toEqual(complete)

      // WHEN: her password session exports her data, then her key
      await adele.password()
      const script = await keyClient(page)
      const byPassword = await exportedTalks(page.request)
      const byKey = await exportedTalks(script)
      await script.dispose()

      // THEN: each leaves the contract out, keeps the rest, and says where to find it
      expect([byPassword, byKey]).toEqual([held, held])

      // WHEN: a member talks to the assistant and exports his data
      await page.context().clearCookies()
      await createAuthenticatedMember(MEMBER)
      const desk = await page.request.post('/api/ai/chat', {
        data: { message: 'Where is the meeting room?', sessionId: 'meeting-room' },
      })
      expect(desk.status()).toBe(200)

      // THEN: his is whole, and says nothing of a passkey
      expect(await exportedTalks(page.request)).toEqual({
        of: MEMBER.email,
        conversations: ['meeting-room'],
        facts: [],
        quotesTheContract: false,
        availableWithPasskey: undefined,
      })

      // WHEN: the agent no longer reads files, and she exports from a password session
      await startServerWithSchema(contractsAppWithoutFiles(), { adminBootstrap: OPERATOR, env })
      await page.context().clearCookies()
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })

      // THEN: the conversation where it read one, and what it remembers, are still left out
      expect(await exportedTalks(page.request)).toEqual(held)

      // WHEN (control): the app offers passkeys without requiring them
      await startServerWithSchema(contractsApp(true), { adminBootstrap: OPERATOR, env })
      await page.context().clearCookies()
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })

      // THEN: her password session exports everything
      expect(await exportedTalks(page.request)).toEqual(complete)
    }
  )

  /** What an agent that read the files of the server remembers is recalled in a passkey session alone. */
  const expectRecallKeepsTheContractForHerPasskey = async ({
    page,
    startServerWithSchema,
    signIn,
    ai,
    executeQuery,
  }: Pick<
    Parameters<Parameters<typeof test>[2]>[0],
    'page' | 'startServerWithSchema' | 'signIn' | 'ai' | 'executeQuery'
  >): Promise<void> => {
    // GIVEN: requireForAdmin, an agent that read a contract on the server, another that shares
    // its memory, and what each remembers of the operator
    const contracts = await makePersonFolder('contracts', { [CONTRACT]: CONTRACT_TEXT })
    const env = serverFolderEnv({ contracts }, PASSKEY_SERVER_ENV)
    const boot = (app: ReturnType<typeof contractsApp | typeof contractsAppWithoutFiles>) =>
      startServerWithSchema(sharingMemory(app), { adminBootstrap: OPERATOR, env })
    await boot(contractsApp(GUARDED))
    const adele = await operatorSessions(page, signIn)
    await talkOfContractAndLunch(page.request, ai)
    await rememberContractAndLunch(executeQuery)
    const contract = expect.stringContaining('480 EUR')
    const lunch = 'She has lunch with her team on Fridays.'

    // THEN (control): her passkey session recalls both
    expect(await recalledBy(page.request)).toEqual([contract, lunch])

    // WHEN: her password session asks the other agent, then her key does
    await adele.password()
    const script = await keyClient(page)
    const byPassword = await recalledBy(page.request)
    const byKey = await recalledBy(script)
    await script.dispose()

    // THEN: each is told of the lunch and nothing else
    expect([byPassword, byKey]).toEqual([[lunch], [lunch]])

    // WHEN: the first agent no longer reads files, and she asks from a password session
    await boot(contractsAppWithoutFiles())
    await page.context().clearCookies()
    await signIn({ email: OPERATOR.email, password: OPERATOR.password })

    // THEN: what it learned when it did is still left out
    expect(await recalledBy(page.request)).toEqual([lunch])

    // WHEN (control): the app offers passkeys without requiring them
    await boot(contractsApp(true))
    await page.context().clearCookies()
    await signIn({ email: OPERATOR.email, password: OPERATOR.password })

    // THEN: her password session recalls both
    expect(await recalledBy(page.request)).toEqual([contract, lunch])
  }

  test(
    'APP-AUTH-PASSKEYS-ADMIN-050: what an agent that reads files on the server remembers is not recalled through another agent sharing its memory to an admin password session or to her API key, once the agent no longer reads files included, while her passkey session recalls it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, ai, executeQuery }) => {
      // GIVEN: two agents that share a memory, one of which read files on the server
      // WHEN: an administrator asks the other one, by password, by her API key and by her passkey
      // THEN: only her passkey session is told what was remembered from the files
      await expectRecallKeepsTheContractForHerPasskey({
        page,
        startServerWithSchema,
        signIn,
        ai,
        executeQuery,
      })
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-REGRESSION: an admin is held at the door until they sign in with a passkey while members carry on',
    { tag: ['@regression', '@domain:auth'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      signIn,
      createAuthenticatedMember,
      executeQuery,
      mailpit,
      webhook,
      ai,
    }) => {
      await startServerWithSchema(accountsApp, {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })

      /** The operator signed in again with her password, her passkey registered (from -001). */
      const passwordOperator = async (): Promise<void> => {
        await page.context().clearCookies()
        await signIn({ email: OPERATOR.email, password: OPERATOR.password })
        expect(await adminPlaneStatuses(page)).toEqual([404, 404])
      }

      await test.step('APP-AUTH-PASSKEYS-ADMIN-003: a member is unaffected', async () => {
        await createAuthenticatedMember({
          email: 'yanis.morel@acme.example',
          password: 'Tilleul-Gare-29!',
        })
        expect((await page.request.get('/api/tables/notes/records')).status()).toBe(200)
        await page.context().clearCookies()
      })

      const { elsewhere, begun } =
        await test.step('APP-AUTH-PASSKEYS-ADMIN-037: of two first passkeys an admin ends adding together, one is stored and the other refused', async () => {
          await signIn({ email: OPERATOR.email, password: OPERATOR.password })
          await page.goto('/account')
          const browsers = [
            await otherBrowserOfOperator(browser, page),
            await otherBrowserOfOperator(browser, page),
          ] as const
          const saved: unknown[] = []
          for (const each of browsers) {
            await addVirtualAuthenticator(each)
            saved.push(await startRegistration(each))
          }
          const ended = await Promise.all(
            browsers.map((each, index) => finishRegistration(each, saved[index]))
          )
          const refused = ended.filter((answer) => answer.status() !== 200)
          expect(refused).toHaveLength(1)
          await expectPasskeyAsked(refused[0]!)
          expect(await listedPasskeys(page)).toHaveLength(1)

          // She starts over with no passkey, one of the two browsers half-way through adding one
          await executeQuery(`DELETE FROM ${sqlFor(activeDialect()).auth('passkey')}`)
          await browsers[1].context().close()
          return { elsewhere: browsers[0], begun: await startRegistration(browsers[0]) }
        })

      const firstDevice =
        await test.step('APP-AUTH-PASSKEYS-ADMIN-001: a password admin is held, can register', async () => {
          await signIn({ email: OPERATOR.email, password: OPERATOR.password })
          const device = await addVirtualAuthenticator(page)
          await expectPasswordAdminHeldButCanRegister(page)
          return device
        })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-037: once an admin holds a passkey, her password session ends, begins and removes none, and the page says what to do', async () => {
        const [first] = await listedPasskeys(page)
        await expectPasskeyAsked(await finishRegistration(elsewhere, begun))
        await elsewhere.context().close()
        await expectPasskeyAsked(await page.request.get(REGISTER_OPTIONS))
        await expectPasskeyAsked(await removePasskey(page.request, first!.id))

        await page.goto('/keys')
        await waitForIslandReady(page, '[data-island="auth-form"]')
        await page.getByRole('button', { name: 'Add a passkey' }).click()
        await expect(page.getByText(/sign in with your passkey/i)).toBeVisible()
        await page.reload()
        await page.getByRole('button', { name: 'Remove' }).click()
        await expect(page.getByText(/sign in with your passkey/i)).toBeVisible()
        expect(await listedPasskeys(page)).toEqual([first])
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-002: a passkey admin is admitted', async () => {
        await expectPasskeyAdminAdmitted(page)
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-004: an admin password session is answered 404 by the account update door and changes no role, while her passkey session changes it', async () => {
        const member = await accountsAt(executeQuery, MEMBER.email)
        const memberId = (member.rows[0] as { id: string }).id
        await passwordOperator()
        const held = await page.request.patch(`/api/auth/admin/users/${memberId}`, {
          data: { role: 'viewer' },
        })
        expect(held.status()).toBe(404)
        expect(await storedRole(executeQuery, MEMBER.email)).toBe('member')

        await passkeyOperator(page)
        const admitted = await page.request.patch(`/api/auth/admin/users/${memberId}`, {
          data: { role: 'viewer' },
        })
        expect(admitted.status()).toBe(200)
        expect(await storedRole(executeQuery, MEMBER.email)).toBe('viewer')
      })

      const newcomer = mailpit.email('lucie')

      await test.step('APP-AUTH-PASSKEYS-ADMIN-005: an admin password session is answered 404 by the invitation door and invites nobody, while her passkey session invites', async () => {
        await passwordOperator()
        const held = await page.request.post('/api/auth/admin/invite-user', {
          data: { email: newcomer, name: 'Lucie Fabre', role: 'member' },
        })
        expect(held.status()).toBe(404)
        const pending = await accountsAt(executeQuery, newcomer)
        expect(pending.rows).toHaveLength(0)

        await passkeyOperator(page)
        const admitted = await page.request.post('/api/auth/admin/invite-user', {
          data: { email: newcomer, name: 'Lucie Fabre', role: 'member' },
        })
        expect(admitted.status()).toBe(200)
        const invited = await accountsAt(executeQuery, newcomer)
        expect(invited.rows).toHaveLength(1)
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-006: an admin password session is answered 404 by the account members list, which her passkey session reads', async () => {
        await passwordOperator()
        const held = await page.request.get('/api/account/lists/members')
        expect(held.status()).toBe(404)
        expect(await held.text()).not.toContain(MEMBER.email)

        await passkeyOperator(page)
        const admitted = await page.request.get('/api/account/lists/members')
        expect(admitted.status()).toBe(200)
        expect(await admitted.text()).toContain(MEMBER.email)
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-007: an admin password session is answered 404 by the account invitations list, which her passkey session reads', async () => {
        // The invitation Lucie received in -005 is still outstanding.
        await passwordOperator()
        const held = await page.request.get('/api/account/lists/invitations')
        expect(held.status()).toBe(404)
        expect(await held.text()).not.toContain(newcomer)

        await passkeyOperator(page)
        const admitted = await page.request.get('/api/account/lists/invitations')
        expect(admitted.status()).toBe(200)
        expect(await admitted.text()).toContain(newcomer)
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-008: an admin password session changes no group and reads no member, her passkey session does both', async () => {
        const member = await accountsAt(executeQuery, MEMBER.email)
        const memberId = (member.rows[0] as { id: string }).id
        await passwordOperator()
        await expectGroupsHeld(page, memberId)

        await passkeyOperator(page)
        await expectGroupsManaged(page, memberId)
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-009: an admin password session is answered 404 on the groups another account is in, and still reads its own', async () => {
        // -008 put Yanis in the marketing group, and left the passkey session open.
        const member = await accountsAt(executeQuery, MEMBER.email)
        const memberId = (member.rows[0] as { id: string }).id
        const memberGroups = `/api/auth/organization/list-user-teams?userId=${memberId}`
        const admitted = await page.request.get(memberGroups)
        expect(admitted.status()).toBe(200)
        expect(await admitted.text()).toContain(MARKETING)

        await passwordOperator()
        const held = await page.request.get(memberGroups)
        expect(held.status()).toBe(404)
        expect(await held.text()).not.toContain(MARKETING)
        const own = await page.request.get('/api/auth/organization/list-user-teams')
        expect(own.status()).toBe(200)
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-042: an admin password session and her key change no application she registered, nor its secret, nor delete it, she still reads her list, and her passkey session does all three', async () => {
        await passkeyOperator(page)
        const payroll = await registerPayroll(page.request)
        const registered = await storedApplication(executeQuery, payroll)
        await passwordOperator()
        const script = await keyClient(page)
        expect(await applicationChangeStatuses(page.request, payroll)).toEqual([401, 401, 401])
        expect(await applicationChangeStatuses(script, payroll)).toEqual([404, 404, 404])
        expect(await storedApplication(executeQuery, payroll)).toEqual(registered)
        await script.dispose()

        const listed = await page.request.get('/api/auth/oauth2/get-clients')
        expect(listed.status()).toBe(200)
        const [shown, ...others] = (await listed.json()) as readonly Record<string, unknown>[]
        expect(shown).toMatchObject({ client_id: payroll, client_name: 'Payroll' })
        expect(shown).not.toHaveProperty('client_secret')
        expect(others).toEqual([])

        await passkeyOperator(page)
        expect(await applicationChangeStatuses(page.request, payroll)).toEqual([200, 200, 200])
        expect(await storedApplication(executeQuery, payroll)).toBeUndefined()
      })

      await test.step("APP-AUTH-PASSKEYS-ADMIN-043: an admin password session and her key read a record's history without its share entries, as a member does, and who it is shared with, and her passkey session reads the entries", async () => {
        await page.context().clearCookies()
        await createAuthenticatedMember(COLLEAGUE)
        await page.context().clearCookies()
        await signIn({ email: MEMBER.email, password: MEMBER.password })
        const client = `/api/tables/clients/records/${await fileClient(page, 'Menuiserie Dubois')}`
        const shared = await page.request.post(`${client}/shares`, {
          data: { email: COLLEAGUE.email, level: 'comment' },
        })
        expect(shared.status(), await shared.text()).toBe(201)
        const toldToYanis = await readHistory(page.request, client)
        expect(toldToYanis.actions).toEqual(['create'])

        await passwordOperator()
        const script = await keyClient(page)
        for (const request of [page.request, script]) {
          expect(await readHistory(request, client)).toEqual(toldToYanis)
          const shares = await request.get(`${client}/shares`)
          expect(shares.status()).toBe(200)
          expect(await shares.text()).toContain(COLLEAGUE.name)
        }
        await script.dispose()

        await passkeyOperator(page)
        const whole = await readHistory(page.request, client)
        expect(whole.actions).toEqual(['create', 'share'])
        expect(whole.text).toContain(COLLEAGUE.email)
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-044: a key made from the id of an administrator is answered alike whether she holds a passkey or not', async () => {
        const holderId = await signedInId(page)
        const [first] = await listedPasskeys(page)
        const found = await executeQuery(
          `UPDATE ${sqlFor(activeDialect()).auth('user')} SET role = 'admin' WHERE email = ${lit(COLLEAGUE.email)} RETURNING id`
        )
        const noraId = (found.rows[0] as { readonly id: string }).id
        const known = { stored: first!.id, holderId }
        await page.context().clearCookies()
        await signIn({ email: MEMBER.email, password: MEMBER.password })
        const ofTheHolder = await toldOfKeys(page.request, keysMadeOf(holderId, known))
        expect(ofTheHolder.filter((told) => told.status < 400)).toEqual([])
        expect(ofTheHolder).toEqual(await toldOfKeys(page.request, keysMadeOf(noraId, known)))
        expect(
          (await executeQuery(`SELECT id, user_id FROM ${sqlFor(activeDialect()).auth('passkey')}`))
            .rows
        ).toEqual([{ id: first!.id, user_id: holderId }])
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-037: her passkey session adds a passkey and removes the first, and a member does both on his password', async () => {
        await passkeyOperator(page)
        const [first] = await listedPasskeys(page)
        await firstDevice.remove()
        const newDevice = await addVirtualAuthenticator(page)
        await registerPasskeyFromAccountPage(page)
        expect((await removePasskey(page.request, first!.id)).status()).toBe(200)
        const [second, ...others] = await listedPasskeys(page)
        expect(others).toEqual([])
        expect(second!.id).not.toBe(first!.id)
        await newDevice.remove()

        await page.context().clearCookies()
        await signIn({ email: MEMBER.email, password: MEMBER.password })
        await expectPasskeysKeptOnPassword(page)
      })

      // The doors that have an address of their own, the passkey required
      await page.context().clearCookies()
      await startServerWithSchema(doorsApp(webhook.getEndpointUrl(), GUARDED), {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
        freshDatabase: true,
      })
      const { user: yanis } = await createAuthenticatedMember(MEMBER)
      const atTheDoors = await operatorSessions(page, signIn)

      await test.step('APP-AUTH-PASSKEYS-ADMIN-015: a password admin files records and touches no grant, a passkey admin gives, changes and withdraws them', async () => {
        await atTheDoors.password()
        const harbour = await fileClient(page, 'Harbour Refit')
        const gift = grantOf(yanis.id, harbour, 'client-reader')
        expect((await page.request.post(GRANTS, gift)).status()).toBe(404)
        expect(await storedGrantRoles(executeQuery)).toEqual([])

        await atTheDoors.passkey()
        const given = await page.request.post(GRANTS, gift)
        expect(given.status()).toBe(201)
        const grant = `${GRANTS}/${((await given.json()) as { id: string }).id}`
        const toEditor = { data: { fields: { role: 'client-editor' } } }
        expect((await page.request.patch(grant, toEditor)).status()).toBe(200)
        const second = await page.request.post(GRANTS, gift)
        const secondId = ((await second.json()) as { id: string }).id
        expect((await page.request.delete(`${GRANTS}/${secondId}`)).status()).toBe(204)
        expect(await (await page.request.get(GRANTS)).text()).toContain(MEMBER.email)

        await atTheDoors.password()
        const listed = await page.request.get(GRANTS)
        const held = [
          listed,
          await page.request.get(grant),
          await page.request.patch(grant, { data: { fields: { role: 'client-reader' } } }),
          await page.request.delete(grant),
        ]
        expect(held.map((answer) => answer.status())).toEqual([404, 404, 404, 404])
        expect(await listed.text()).not.toContain(MEMBER.email)
        expect(await storedGrantRoles(executeQuery)).toEqual(['client-editor'])
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-016: a password admin reaches no webhook route and sends nothing, a passkey admin reaches all five', async () => {
        await atTheDoors.password()
        const deliveryId = await fileDeliveredOrder(page, executeQuery)
        expect(await webhookStatuses(page.request, deliveryId)).toEqual(EVERY_WEBHOOK_ROUTE(404))
        expect(await loggedDeliveries(executeQuery, 1)).toEqual([deliveryId])

        await atTheDoors.passkey()
        expect(await webhookStatuses(page.request, deliveryId)).toEqual(EVERY_WEBHOOK_ROUTE(200))
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-017: a password admin clears no two-step lock, a passkey admin clears it', async () => {
        await lockSecondStep(executeQuery, yanis.id)
        await atTheDoors.password()
        const held = await page.request.post(UNLOCK, { data: { userId: yanis.id } })
        expect(held.status()).toBe(404)
        expect(await wrongCodesOf(executeQuery, yanis.id)).toBe(10)

        await atTheDoors.passkey()
        const cleared = await page.request.post(UNLOCK, { data: { userId: yanis.id } })
        expect(cleared.status()).toBe(200)
        expect(await wrongCodesOf(executeQuery, yanis.id)).toBe(0)
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-018: who connected an account is answered to a password admin as an unknown connection, and read by a passkey admin', async () => {
        await atTheDoors.password()
        const held = await page.request.get(ROSTER)
        const unknown = await page.request.get('/api/connections/no-such-connection/users')
        expect(held.status()).toBe(404)
        expect(await held.json()).toEqual(await unknown.json())

        await atTheDoors.passkey()
        const admitted = await page.request.get(ROSTER)
        expect(admitted.status()).toBe(200)
        expect(await admitted.json()).toMatchObject({ users: [{ userId: yanis.id }] })
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-019: the click split is held with the other analytics reports, and both open to a passkey admin', async () => {
        const today = new Date().toISOString()
        const overview = `/api/analytics/overview?from=${today}&to=${today}`
        await atTheDoors.password()
        expect((await page.request.get(overview)).status()).toBe(404)
        expect((await page.request.get(SPLIT)).status()).toBe(404)

        await atTheDoors.passkey()
        expect((await page.request.get(overview)).status()).toBe(200)
        expect((await page.request.get(SPLIT)).status()).toBe(200)
      })

      await test.step("APP-AUTH-PASSKEYS-ADMIN-020: an admin's key, minted from her passkey session, opens none of these doors and keeps the app's tables", async () => {
        await executeQuery(`DELETE FROM ${sqlFor(activeDialect()).auth('two_factor')}`)
        await lockSecondStep(executeQuery, yanis.id)
        await atTheDoors.passkey()
        const script = await keyClient(page)
        const before = await loggedDeliveries(executeQuery, 1)
        const filed = await script.post('/api/tables/orders/records', {
          data: { fields: { customer: 'Boulangerie Ferrand' } },
        })
        expect(filed.status()).toBe(201)
        const delivered = await loggedDeliveries(executeQuery, before.length + 1)

        expect(await adminDoorStatuses(script, yanis.id)).toEqual({
          grants: 404,
          roster: 404,
          split: 404,
          unlock: 404,
        })
        expect(await webhookStatuses(script, delivered[0]!)).toEqual(EVERY_WEBHOOK_ROUTE(404))
        expect(await wrongCodesOf(executeQuery, yanis.id)).toBe(10)
        expect(await loggedDeliveries(executeQuery, 1)).toEqual(delivered)
        await script.dispose()
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-021: without the requirement a password admin and her key keep these doors, and a member finds none', async () => {
        await page.context().clearCookies()
        await startServerWithSchema(doorsApp(webhook.getEndpointUrl(), true), {
          adminBootstrap: OPERATOR,
          env: PASSKEY_SERVER_ENV,
          freshDatabase: true,
        })
        const { user: member } = await createAuthenticatedMember(MEMBER)
        await lockSecondStep(executeQuery, member.id)
        expect(await adminDoorStatuses(page.request, member.id)).toEqual({
          grants: 404,
          roster: 404,
          split: 404,
          unlock: 404,
        })
        expect(await webhookStatuses(page.request, '1')).toEqual(EVERY_WEBHOOK_ROUTE(404))

        await page.context().clearCookies()
        await signIn({ email: OPERATOR.email, password: OPERATOR.password })
        const deliveryId = await fileDeliveredOrder(page, executeQuery)
        const script = await keyClient(page)
        const open = { grants: 200, roster: 200, split: 200 }
        expect(await adminDoorStatuses(page.request, member.id)).toEqual({ ...open, unlock: 200 })
        expect(await webhookStatuses(page.request, deliveryId)).toEqual(EVERY_WEBHOOK_ROUTE(200))
        expect(await adminDoorStatuses(script, member.id)).toMatchObject(open)
        expect(await webhookStatuses(script, deliveryId)).toEqual(EVERY_WEBHOOK_ROUTE(200))
        await script.dispose()
      })

      // What an administrator does while she runs the office, the passkey required
      const cloud = await startStandInCloud()
      try {
        await page.context().clearCookies()
        await startServerWithSchema(operationsApp(GUARDED), {
          adminBootstrap: OPERATOR,
          env: { ...PASSKEY_SERVER_ENV, ...platformSsoEnv(cloud) },
          freshDatabase: true,
        })
        const monitor = await playwrightRequest.newContext({
          baseURL: new URL((await page.request.get('/api/health')).url()).origin,
        })
        await createAuthenticatedMember(MEMBER)
        const waiting = await startByHand(page.request, 'send-later')
        const asOperator = await operatorSessions(page, signIn)
        await asOperator.password()
        const script = await keyClient(page)
        const everyHeldCaller = [page.request, script]

        await test.step('APP-AUTH-PASSKEYS-ADMIN-051: the held calls of an agent only automations run are an undeclared agent’s to a password admin and to her key, and decided by a passkey admin', async () => {
          const heldId = await holdReminder(page, ai, executeQuery, 'INV-2026-0412')
          const undeclared = await page.request.get('/api/agents/no-such-agent/approvals')
          for (const request of everyHeldCaller) {
            const listed = await request.get(`${AGENT_APPROVALS}?status=pending`)
            const answers = [
              listed,
              await request.get(`${AGENT_APPROVALS}/${heldId}`),
              await request.post(`${AGENT_APPROVALS}/${heldId}/approve`),
              await request.post(`${AGENT_APPROVALS}/${heldId}/reject`),
            ]
            expect(answers.map((answer) => answer.status())).toEqual([404, 404, 404, 404])
            expect(await listed.json()).toEqual(await undeclared.json())
          }
          expect((await executeQuery('SELECT id FROM reminders')).rows).toHaveLength(0)

          await asOperator.passkey()
          const approved = await page.request.post(`${AGENT_APPROVALS}/${heldId}/approve`)
          expect(approved.status()).toBe(200)
          await expect
            .poll(async () => (await executeQuery('SELECT id FROM reminders')).rows.length)
            .toBe(1)
        })

        await test.step('APP-AUTH-PASSKEYS-ADMIN-052: only a passkey admin rebuilds the knowledge', async () => {
          const rebuild = ['/api/ai/rag/rebuild', { data: { agent: 'helper' } }] as const
          await asOperator.password()
          for (const request of everyHeldCaller) {
            expect((await request.post(...rebuild)).status()).toBe(404)
          }

          await asOperator.passkey()
          expect((await page.request.post(...rebuild)).status()).toBe(200)
        })

        await test.step('APP-AUTH-PASSKEYS-ADMIN-024: only a passkey admin opens the API reference', async () => {
          await asOperator.password()
          expect(await referenceStatuses(page.request)).toEqual([404, 404, 404])
          expect(await referenceStatuses(script)).toEqual([404, 404, 404])

          await asOperator.passkey()
          expect(await referenceStatuses(page.request)).toEqual([200, 200, 200])
        })

        await test.step('APP-AUTH-PASSKEYS-ADMIN-025: a password admin and her key keep the runs she started by hand and no other, a passkey admin has every run', async () => {
          await asOperator.password()
          const hers = await startByHand(page.request, 'close-month', { month: '2026-11' })
          for (const request of everyHeldCaller) {
            const listed = await listedRuns(request)
            expect(listed).toContain(hers)
            expect(listed).not.toContain(waiting)
            const ofAutomation = await request.get('/api/automations/send-later/runs')
            expect(ofAutomation.status()).toBe(200)
            expect(await ofAutomation.json()).toEqual([])
            expect(await runStatuses(request, waiting)).toEqual({
              read: 404,
              replay: 404,
              cancel: 404,
            })
          }
          expect(await statusOfRun(executeQuery, waiting)).toBe('waiting-delay')
          expect((await page.request.get(`/api/automations/runs/${hers}`)).status()).toBe(200)
          const replayed = await page.request.post(`/api/automations/runs/${hers}/replay`)
          expect(replayed.status()).toBe(200)

          await asOperator.passkey()
          expect(await listedRuns(page.request)).toContain(waiting)
          expect((await page.request.get(`/api/automations/runs/${waiting}`)).status()).toBe(200)
          const cancelled = await page.request.post(`/api/automations/runs/${waiting}/cancel`)
          expect(cancelled.status()).toBe(200)
          expect(await statusOfRun(executeQuery, waiting)).toBe('cancelled')
        })

        await test.step('APP-AUTH-PASSKEYS-ADMIN-026: a password admin reads and decides a run whose request asks her', async () => {
          await page.context().clearCookies()
          await signIn({ email: MEMBER.email, password: MEMBER.password })
          const order = await startByHand(page.request, 'order-supplies', { item: 'printer paper' })
          await asOperator.password()
          expect(await listedRuns(page.request)).toContain(order)
          expect((await page.request.get(`/api/automations/runs/${order}`)).status()).toBe(200)
          const asked = await executeQuery(
            `SELECT id FROM ${sqlFor(activeDialect()).sys('automation_approval_requests')} WHERE run_id = ${lit(order)}`
          )
          const requestId = String((asked.rows[0] as { readonly id: unknown }).id)
          const approved = await page.request.post(
            `/api/automations/runs/${order}/approvals/${requestId}/approve`
          )
          expect(approved.status()).toBe(200)
          await expect.poll(() => statusOfRun(executeQuery, order)).toBe('completed')
        })

        await test.step('APP-AUTH-PASSKEYS-ADMIN-027: a draft form is an unknown one to a password admin and to her key, and previewed by a passkey admin', async () => {
          await asOperator.password()
          for (const request of everyHeldCaller) {
            expect((await request.get('/forms/autumn-survey')).status()).toBe(404)
            expect((await request.get('/autumn')).status()).toBe(404)
            expect((await request.get('/forms/contact')).status()).toBe(200)
          }

          await asOperator.passkey()
          await page.goto('/forms/autumn-survey')
          await expect(page.getByRole('heading', { name: 'Autumn survey' })).toBeVisible()
          await expect(
            page.getByRole('status').filter({ hasText: /only admins see this form/i })
          ).toBeVisible()
        })

        await test.step('APP-AUTH-PASSKEYS-ADMIN-028: only a passkey admin starts a link of her account to Sovrium Cloud', async () => {
          const link = { data: { provider: CLOUD_PROVIDER_ID, callbackURL: '/account' } }
          await asOperator.password()
          const held = await page.request.post('/api/auth/link-social', link)
          const keyed = await script.post('/api/auth/link-social', link)
          expect([held.status(), keyed.status()]).toEqual([404, 404])
          expect(await held.text()).not.toContain(cloud.issuer)
          expect(await cloudLinks(executeQuery)).toHaveLength(0)

          await asOperator.passkey()
          const started = await page.request.post('/api/auth/link-social', link)
          expect(started.status()).toBe(200)
          expect(((await started.json()) as { readonly url: string }).url).toContain(cloud.issuer)
        })

        await test.step('APP-AUTH-PASSKEYS-ADMIN-029: a password admin and her key see the invite links she made and she revokes only those, a passkey admin everybody’s', async () => {
          await executeQuery(
            `UPDATE ${sqlFor(activeDialect()).auth('user')} SET role = 'manager' WHERE email = ${lit(MEMBER.email)}`
          )
          await page.context().clearCookies()
          await signIn({ email: MEMBER.email, password: MEMBER.password })
          const his = await makeInviteLink(page.request)

          await asOperator.password()
          const kept = await makeInviteLink(page.request)
          const ended = await makeInviteLink(page.request)
          for (const request of everyHeldCaller) {
            expect(await shownInviteLinks(request)).toEqual([kept, ended].toSorted())
          }
          expect((await page.request.delete(`${INVITE_LINKS}/${his}`)).status()).toBe(404)
          expect((await page.request.delete(`${INVITE_LINKS}/${ended}`)).status()).toBe(200)

          await asOperator.passkey()
          expect(await shownInviteLinks(page.request)).toEqual([his, kept].toSorted())
          expect((await page.request.delete(`${INVITE_LINKS}/${his}`)).status()).toBe(200)
          expect(await shownInviteLinks(page.request)).toEqual([kept])
        })

        await test.step('APP-AUTH-PASSKEYS-ADMIN-030: the health check tells a password admin and her key what it tells anybody, and the detail to a passkey admin', async () => {
          await asOperator.password()
          for (const request of [monitor, ...everyHeldCaller]) {
            expect(await healthAnswers(request)).toEqual(SHORT_HEALTH)
          }

          await asOperator.passkey()
          const told = await healthAnswers(page.request)
          expect(told.plain.body).toMatchObject({
            status: 'ok',
            version: '3.2.0',
            app: { name: guardedApp.name },
            ai: {},
            speech: {},
          })
          expect(told.probe).toEqual(SHORT_HEALTH.probe)
        })

        await test.step('APP-AUTH-PASSKEYS-ADMIN-031: a page draws a password admin no members list and no Access or Permissions tab, and all three to a passkey admin', async () => {
          await asOperator.password()
          const harbour = await fileClient(page, 'Harbour Refit')
          const members = page.getByRole('table', { name: 'Members' })
          const sheet = page.getByRole('dialog')
          await page.goto('/people')
          await expect(page.getByRole('table', { name: 'My sessions' })).toBeVisible()
          await expect(members).toHaveCount(0)
          await page.goto(`/clients?record=${harbour}`)
          await expect(sheet.getByRole('tab', { name: 'Activity' })).toBeVisible()
          await expect(sheet.getByRole('tab', { name: 'Access' })).toHaveCount(0)
          await expect(sheet.getByRole('tab', { name: 'Permissions' })).toHaveCount(0)

          await asOperator.passkey()
          await page.goto('/people')
          await expect(members.getByText(OPERATOR.name)).toBeVisible()
          await page.goto(`/clients?record=${harbour}`)
          await expect(sheet.getByRole('tab', { name: 'Access' })).toBeVisible()
          await expect(sheet.getByRole('tab', { name: 'Permissions' })).toBeVisible()
        })

        await Promise.all([monitor.dispose(), script.dispose()])
      } finally {
        await cloud.close()
      }

      await test.step('APP-AUTH-PASSKEYS-ADMIN-032: without the requirement a password admin and her key keep the held calls, the rebuild, the reference, every run, the draft form, the links and the health detail', async () => {
        await page.context().clearCookies()
        await startServerWithSchema(operationsApp(true), {
          adminBootstrap: OPERATOR,
          env: PASSKEY_SERVER_ENV,
          freshDatabase: true,
        })
        await createAuthenticatedMember(MEMBER)
        const his = await startByHand(page.request, 'close-month', { month: '2026-11' })
        await page.context().clearCookies()
        await signIn({ email: OPERATOR.email, password: OPERATOR.password })
        const script = await keyClient(page)
        for (const request of [page.request, script]) {
          expect((await request.get(AGENT_APPROVALS)).status()).toBe(200)
          const rebuilt = await request.post('/api/ai/rag/rebuild', { data: { agent: 'helper' } })
          expect(rebuilt.status()).toBe(200)
          expect(await referenceStatuses(request)).toEqual([200, 200, 200])
          expect(await listedRuns(request)).toContain(his)
          expect(await shownInviteLinks(request)).toEqual([])
          expect((await healthAnswers(request)).plain.body).toHaveProperty('ai')
        }
        expect((await page.request.get('/forms/autumn-survey')).status()).toBe(200)
        await script.dispose()
      })

      // A client desk people chat with, invite links whose makers the app does not name,
      // and what people wait for somebody to decide
      await page.context().clearCookies()
      const contracts = await makePersonFolder('contracts', { [CONTRACT]: CONTRACT_TEXT })
      const deskEnv = serverFolderEnv({ contracts }, ANSWERS_ENV)
      await startServerWithSchema(deskStaffAndContractsApp(GUARDED), {
        adminBootstrap: OPERATOR,
        env: deskEnv,
        freshDatabase: true,
      })
      const claire = mailpit.email('claire')
      const hugo = mailpit.email('hugo')
      const { user: tasksOwner } = await createAuthenticatedMember(MEMBER)
      const task = await fileTask(page, tasksOwner.id)
      const toldToYanis = await escalate(page.request, task)
      const refusedToMember = await page.request.post(INVITE_LINKS, { data: { role: 'member' } })
      await seedEmail(ai, 'Send Claire', claire)
      const his = await askClientDesk(page.request, 'Send Claire her quote')
      const asked = await askToEdit(page.request, 'I write the newsletter from Monday')
      const vote = await startByHand(page.request, 'committee-vote')
      const order = await startByHand(page.request, 'order-supplies')
      const atTheDesk = await operatorSessions(page, signIn)
      await atTheDesk.password()
      const deskKey = await keyClient(page)

      await test.step('APP-AUTH-PASSKEYS-ADMIN-033: where no maker of invite links is named, a password admin and her key are answered as a member is, and a passkey admin makes one', async () => {
        expect(refusedToMember.status()).toBe(404)
        for (const request of [page.request, deskKey]) {
          const held = await request.post(INVITE_LINKS, { data: { role: 'member' } })
          expect(held.status()).toBe(404)
          expect(await held.json()).toEqual(await refusedToMember.json())
        }
        expect(
          (await executeQuery(`SELECT id FROM ${sqlFor(activeDialect()).auth('invite_link')}`)).rows
        ).toHaveLength(0)

        await atTheDesk.passkey()
        const made = await makeInviteLink(page.request)
        expect(await shownInviteLinks(page.request)).toEqual([made])
      })

      await test.step("APP-AUTH-PASSKEYS-ADMIN-034: a password admin and her key decide nothing held in somebody else's chat nor approve her own email, she keeps what any person may do, and a passkey admin decides them all", async () => {
        const mailBefore = await mailpit.getEmailCount()
        await atTheDesk.password()
        for (const request of [page.request, deskKey]) {
          expect(await shownRequests(request)).toEqual([])
          const answers = [
            await request.get(`${DESK_APPROVALS}/${his}`),
            await request.post(`${DESK_APPROVALS}/${his}/approve`),
            await request.post(`${DESK_APPROVALS}/${his}/reject`),
          ]
          expect(answers.map((answer) => answer.status())).toEqual([404, 404, 404])
        }

        await seedEmail(ai, 'Send Hugo', hugo)
        const line = await askOnDeskPage(page, 'Send Hugo his quote')
        await expect(line.getByTestId('chat-deny')).toBeVisible()
        await expect(line.getByTestId('chat-approve')).toHaveCount(0)
        const [hers] = await shownRequests(page.request)
        const fromChat = { data: { decision: 'approve' } }
        const refusals = [
          await page.request.post(`/api/ai/chat/approvals/${hers}`, fromChat),
          await page.request.post(`${DESK_APPROVALS}/${hers}/approve`),
          await deskKey.post(`${DESK_APPROVALS}/${hers}/approve`),
        ]
        // 403 OK: she reads her own request, so there is no secret to keep from her
        expect(refusals.map((answer) => answer.status())).toEqual([403, 403, 403])
        expect(await mailpit.getEmailCount()).toBe(mailBefore)

        const direct = await page.request.post('/api/agents/client-desk/execute', {
          data: { action: 'record.create', table: 'clients', fields: { name: 'Atelier Lumen' } },
        })
        expect(direct.status()).toBe(202)
        const asked = `${DESK_APPROVALS}/${((await direct.json()) as { approvalId: string }).approvalId}`
        // 403 OK: the request is her own, so there is no secret to keep from her
        expect((await page.request.post(`${asked}/approve`)).status()).toBe(403)
        expect((await page.request.post(`${asked}/reject`)).status()).toBe(200)

        const client = { table: 'clients', fields: { name: 'Menuiserie Dubois' } }
        await ai.seedToolCallResponse(
          'File Menuiserie Dubois',
          [{ name: 'record.create', arguments: client }],
          { once: true }
        )
        const filed = await askClientDesk(page.request, 'File Menuiserie Dubois as a client')
        expect((await page.request.post(`${DESK_APPROVALS}/${filed}/approve`)).status()).toBe(200)
        expect((await executeQuery('SELECT name FROM clients')).rows).toEqual([
          { name: 'Menuiserie Dubois' },
        ])

        await atTheDesk.passkey()
        expect(await shownRequests(page.request)).toEqual(expect.arrayContaining([his, hers]))
        for (const request of [his, hers]) {
          const approved = await page.request.post(`${DESK_APPROVALS}/${request}/approve`)
          expect(approved.status()).toBe(200)
        }
        await mailpit.waitForEmail((mail) => mail.To[0]?.Address === claire)
        await mailpit.waitForEmail((mail) => mail.To[0]?.Address === hugo)

        await seedEmail(ai, 'Remind Hugo', hugo)
        const next = await askOnDeskPage(page, 'Remind Hugo about his quote')
        await expect(next.getByTestId('chat-approve')).toBeVisible()
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-035: a password admin and her key are shown no access request of somebody else and decide none, a passkey admin decides it', async () => {
        await atTheDesk.password()
        for (const request of [page.request, deskKey]) {
          expect(await shownAccessRequests(request)).toEqual([])
          const answers = [
            await request.post(`${ACCESS_REQUESTS}/${asked}/approve`),
            await request.post(`${ACCESS_REQUESTS}/${asked}/decline`),
          ]
          expect(answers.map((answer) => answer.status())).toEqual([404, 404])
        }
        expect(await storedRole(executeQuery, MEMBER.email)).toBe('member')

        await atTheDesk.passkey()
        expect(await shownAccessRequests(page.request)).toEqual([asked])
        const granted = await page.request.post(`${ACCESS_REQUESTS}/${asked}/approve`)
        expect(granted.status()).toBe(200)
        expect(await storedRole(executeQuery, MEMBER.email)).toBe('editor')
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-036: a password admin and her key answer the approval that asks the administrators and no vote among other people, which a passkey admin closes', async () => {
        await atTheDesk.password()
        const ballot = await approvalAddress(executeQuery, vote)
        for (const request of [page.request, deskKey]) {
          expect(await shownAutomationApprovals(request)).toEqual(['order-supplies'])
          const answers = [
            await request.post(`${ballot}/approve`),
            await request.post(`${ballot}/reject`),
          ]
          expect(answers.map((answer) => answer.status())).toEqual([404, 404])
        }
        expect(await statusOfRun(executeQuery, vote)).toBe('waiting-approval')
        const ordered = await page.request.post(
          `${await approvalAddress(executeQuery, order)}/approve`
        )
        expect(ordered.status()).toBe(200)

        await atTheDesk.passkey()
        expect(await shownAutomationApprovals(page.request)).toEqual(['committee-vote'])
        expect((await page.request.post(`${ballot}/approve`)).status()).toBe(200)
        await expect.poll(() => statusOfRun(executeQuery, vote)).toBe('completed')
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-038: a password admin and her key start no schedule, register no application, and read the feed and the directory as a member does, a passkey admin has all four', async () => {
        const operator = await signedInId(page)
        await page.context().clearCookies()
        const { user: nora } = await createAuthenticatedMember(COLLEAGUE)
        await ai.seedToolCallResponse(
          'File Garage Morin',
          [
            {
              name: 'record.create',
              arguments: { table: 'clients', fields: { name: 'Garage Morin' } },
            },
          ],
          { once: true }
        )
        const filed = await askClientDesk(page.request, 'File Garage Morin as a client')
        expect((await page.request.post(`${DESK_APPROVALS}/${filed}/approve`)).status()).toBe(200)
        await page.context().clearCookies()
        await signIn({ email: MEMBER.email, password: MEMBER.password })
        const dubois = await fileClient(page, 'Menuiserie Dubois')
        const lumen = await fileClient(page, 'Atelier Lumen')

        await atTheDesk.passkey()
        for (const grant of [
          grantOf(operator, dubois, 'client-reader'),
          grantOf(tasksOwner.id, dubois, 'client-reader'),
          grantOf(nora.id, lumen, 'client-reader'),
        ]) {
          expect((await page.request.post(GRANTS, grant)).status()).toBe(201)
        }

        await atTheDesk.password()
        for (const request of [page.request, deskKey]) {
          expect((await request.post(START_REPORT, { data: {} })).status()).toBe(404)
          const feed = await readFeed(request)
          expect(feed.text).toContain(MEMBER.name)
          expect(feed.text).not.toContain(MEMBER.email)
          expect(feed.decided).not.toContain(filed)
          const his = await request.get(`/api/activity?userId=${tasksOwner.id}`)
          const hers = await request.get(`/api/activity?userId=${operator}`)
          expect([his.status(), hers.status()]).toEqual([404, 200])
          expect(await listedPeople(request)).toEqual([OPERATOR.name, MEMBER.name])
        }
        expect((await registerApplication(page.request, 'Payroll export')).status()).toBe(401)
        expect((await registerApplication(deskKey, 'Payroll export')).status()).toBe(404)
        expect(await registeredApplications(executeQuery)).toEqual([])
        await deskKey.dispose()

        await atTheDesk.passkey()
        await expectEverydayDoorsOpen(page, executeQuery, { yanisId: tasksOwner.id })
        expect((await readFeed(page.request)).decided).toContain(filed)
      })

      const toldToHer =
        await test.step("APP-AUTH-PASSKEYS-ADMIN-039: a password admin is told of a run, a repeated press and a form's questions what a member is told, a passkey admin the whole", async () => {
          const press = `press-${crypto.randomUUID()}`
          expect(await (await readTasks(page.request, press)).text()).toContain(MEMBER.email)
          const whole = await escalate(page.request, task)
          expect(whole).not.toEqual(toldToYanis)
          const drawn = await page.request.get('/inbox/exit-interview')
          expect(await drawn.text()).toContain(EXIT_QUESTION)

          await atTheDesk.password()
          const repeated = await readTasks(page.request, press)
          expect(repeated.status()).toBe(200)
          expect(await repeated.text()).not.toContain(MEMBER.email)
          expect(await escalate(page.request, task)).toEqual(toldToYanis)
          const redrawn = await page.request.get('/inbox/exit-interview')
          expect(redrawn.status()).toBe(200)
          expect(await redrawn.text()).not.toContain(EXIT_QUESTION)
          return whole
        })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-041: an admin password session and her key approve no account an agent waits to open, whoever asked for it, and her approval of another call lets the agent open none, while she may reject it and her passkey session approves it', async () => {
        await atTheDesk.passkey()
        const lea = openAccount('Léa Fontaine', 'lea.fontaine@acme.example', 'member')
        const [held] = await askAgent(page.request, ai, 'people-office', [lea])
        const hers = String(held?.['approvalId'])
        await seedCalls(ai, [openAccount('Hugo Bernard', 'hugo.bernard@acme.example', 'member')])
        const sent = await page.request.post('/api/automations/new-starter/webhook', {
          data: { name: 'Hugo Bernard' },
        })
        expect(sent.status()).toBe(200)
        const both = await waitingAt(page.request, OFFICE_APPROVALS)
        expect(both).toHaveLength(2)
        const sentByTool = String(both.find((id) => id !== hers))
        const before = await storedPeople(executeQuery)

        await atTheDesk.password()
        const script = await keyClient(page)
        const refusals = [
          await decideInChat(page.request, hers, 'approve'),
          await page.request.post(`${OFFICE_APPROVALS}/${hers}/approve`),
          await page.request.post(`${OFFICE_APPROVALS}/${sentByTool}/approve`),
          await script.post(`${OFFICE_APPROVALS}/${hers}/approve`),
          await script.post(`${OFFICE_APPROVALS}/${sentByTool}/approve`),
        ]
        await script.dispose()
        // 403 OK: she reads both requests, so there is no secret to keep from her
        expect(refusals.map((answer) => answer.status())).toEqual([403, 403, 403, 403, 403])
        expect(await waitingAt(page.request, OFFICE_APPROVALS)).toEqual(both)

        await atTheDesk.passkey()
        const [filing] = await askAgent(page.request, ai, 'staff-desk', [
          {
            cue: 'file the arrival of Inès Moreau',
            name: 'record.create',
            arguments: { table: 'arrivals', fields: { name: 'Inès Moreau' } },
          },
          openAccount('Inès Moreau', 'ines.moreau@acme.example', 'member'),
        ])
        await atTheDesk.password()
        const goesOn = await decideInChat(page.request, String(filing?.['approvalId']), 'approve')
        expect((await toldOf(goesOn)).at(-1)).toMatchObject({
          name: 'auth.createUser',
          outcome: 'denied',
        })
        expect((await executeQuery('SELECT name FROM arrivals')).rows).toEqual([
          { name: 'Inès Moreau' },
        ])
        expect(await storedPeople(executeQuery)).toEqual(before)
        const rejected = await page.request.post(`${OFFICE_APPROVALS}/${sentByTool}/reject`)
        expect(rejected.status()).toBe(200)
        expect(await waitingAt(page.request, OFFICE_APPROVALS)).toEqual([hers])

        await atTheDesk.passkey()
        const approved = await decideInChat(page.request, hers, 'approve')
        expect(approved.status()).toBe(200)
        await approved.text()
        expect(await storedRole(executeQuery, 'lea.fontaine@acme.example')).toBe('member')
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-048: a past conversation with an agent that reads files on the server is one the app does not have to an admin password session and to her key, and no other agent is sent it, while her passkey session reads it', async () => {
        await talkOfContractAndLunch(page.request, ai)
        const past = '/api/ai/conversations/lefevre-fee'
        const whole = await listedConversations(page.request)
        expect(whole.sessions).toContain('lefevre-fee')
        expect(await (await page.request.get(past)).text()).toContain(CONTRACT_TEXT)
        await atTheDesk.password()
        const script = await keyClient(page)
        for (const request of [page.request, script]) {
          const listed = await listedConversations(request)
          expect(listed.sessions).toContain('team-lunch')
          expect(listed.sessions).not.toContain('lefevre-fee')
          expect(listed.total).toBe(listed.sessions.length)
          const read = await request.get(past)
          const unknown = await request.get('/api/ai/conversations/no-such-one')
          expect(read.status()).toBe(404)
          expect(await read.json()).toEqual(await unknown.json())
          const goesOn = await request.post('/api/ai/chat', {
            data: { message: 'Repeat what you told me', sessionId: 'lefevre-fee' },
          })
          expect(goesOn.status()).toBe(200)
          const sent = JSON.stringify((await ai.getChatRequests()).at(-1)?.messages)
          expect(sent).toContain('Repeat what you told me')
          expect(sent).not.toContain('480 EUR')
        }
        await script.dispose()
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-049: the data an admin exports from a password session or with her key leaves out her conversations with an agent that reads files on the server and what it remembers of her, and says so, while her passkey session exports everything', async () => {
        await rememberContractAndLunch(executeQuery)
        const script = await keyClient(page)
        for (const request of [page.request, script]) {
          const held = await exportedTalks(request)
          expect(held.conversations).toContain('team-lunch')
          expect(held.conversations).not.toContain('lefevre-fee')
          expect(held).toMatchObject({
            facts: ['lunch-fact'],
            quotesTheContract: false,
            availableWithPasskey: ['aiConversations', 'aiFacts'],
          })
        }
        await script.dispose()
        await atTheDesk.passkey()
        const complete = await exportedTalks(page.request)
        expect(complete.conversations).toContain('lefevre-fee')
        expect(complete).toMatchObject({
          facts: ['contract-fact', 'lunch-fact'],
          quotesTheContract: true,
          availableWithPasskey: undefined,
        })
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-045: an agent that moves files on the server is an agent the app does not have to an admin password session and to her key, which may only reject the calls it holds, while her passkey session uses it', async () => {
        const [held] = await askAgent(page.request, ai, 'contract-filer', [FILE_CONTRACT])
        const waiting = String(held?.['approvalId'])
        await atTheDesk.password()
        const script = await keyClient(page)
        for (const request of [page.request, script]) {
          const answers = await agentAnswers(request, 'contract-filer')
          expect(answers).toEqual(await agentAnswers(request, 'no-such-agent'))
          expect(answers.map((answer) => answer.status)).toEqual([404, 404, 404, 404, 404])
          const listed = await request.get('/api/agents')
          expect(listed.status()).toBe(200)
          expect(await listed.text()).not.toContain('contract-filer')
          // 403 OK: she reads the request, so there is no secret to keep from her
          expect((await request.post(`${FILER_APPROVALS}/${waiting}/approve`)).status()).toBe(403)
          expect(await waitingAt(request, FILER_APPROVALS)).toEqual([waiting])
        }
        await script.dispose()
        // 403 OK: the call is held in her own chat, so there is no secret to keep from her
        expect((await decideInChat(page.request, waiting, 'approve')).status()).toBe(403)
        expect((await decideInChat(page.request, waiting, 'reject')).status()).toBe(200)
        expect(await waitingAt(page.request, FILER_APPROVALS)).toEqual([])
        expect(await contracts.names()).toEqual([CONTRACT])

        await atTheDesk.passkey()
        const [again] = await askAgent(page.request, ai, 'contract-filer', [FILE_CONTRACT])
        const filed = await decideInChat(page.request, String(again?.['approvalId']), 'approve')
        expect(filed.status()).toBe(200)
        await filed.text()
        expect(await contracts.has(FILED_CONTRACT)).toBe(true)
        expect(await contracts.has(CONTRACT)).toBe(false)
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-046: an admin password session and her key start the schedule of an agent that opens accounts and it opens none, while her passkey session has it open the account', async () => {
        await atTheDesk.password()
        const script = await keyClient(page)
        const odile = openAccount('Odile Garnier', 'odile.garnier@acme.example', 'member')
        const before = await storedPeople(executeQuery)
        for (const request of [page.request, script]) {
          await ai.reset()
          await seedCalls(ai, [odile])
          expect((await request.post(STAFF_ROUND)).status()).toBe(200)
          expect((await ai.getChatRequests()).length).toBeGreaterThan(0)
          expect(await storedPeople(executeQuery)).toEqual(before)
        }
        await script.dispose()
        await atTheDesk.passkey()
        await seedCalls(ai, [odile])
        expect((await page.request.post(STAFF_ROUND)).status()).toBe(200)
        expect(await storedRole(executeQuery, 'odile.garnier@acme.example')).toBe('member')
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-047: a question of an agent that reads files on the server is an unknown one to an admin password session and to her key, and an answer she gives another agent from there lets it open no account', async () => {
        const sorting = await askedBack(page.request, ai, 'contract-filer', {
          message: 'Sort the contracts',
          question: 'By client or by year?',
        })
        const remi = openAccount('Rémi Lacroix', 'remi.lacroix@acme.example', 'member')
        const team = {
          message: `Please open the ${remi.cue}`,
          question: 'Which team does he join?',
        }
        const joining = await askedBack(page.request, ai, 'staff-desk', team)
        await atTheDesk.password()
        const script = await keyClient(page)
        const before = await storedPeople(executeQuery)
        for (const request of [page.request, script]) {
          const refused = await answerBack(request, sorting, 'client')
          expect(refused.status()).toBe(404)
          const unknown = await answerBack(request, 'elc_00000000', 'client')
          expect(await refused.json()).toEqual(await unknown.json())
        }
        await script.dispose()
        await seedCalls(ai, [remi])
        const goesOn = await answerBack(page.request, joining, 'Accounts')
        expect(await toldOf(goesOn)).toMatchObject([{ name: 'auth.createUser', outcome: 'denied' }])
        expect(await storedPeople(executeQuery)).toEqual(before)

        await atTheDesk.passkey()
        expect((await answerBack(page.request, sorting, 'client')).status()).toBe(200)
        const asked = await askedBack(page.request, ai, 'staff-desk', team)
        await seedCalls(ai, [remi])
        const opened = await answerBack(page.request, asked, 'Accounts')
        expect(await toldOf(opened)).toMatchObject([{ name: 'auth.createUser', outcome: 'ok' }])
        expect(await storedRole(executeQuery, 'remi.lacroix@acme.example')).toBe('member')
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-040: an agent asked by an admin password session or her key opens no account, gives no role and bans nobody, answers her as it answers a member, and does all three for her passkey session', async () => {
        const nora = await accountsAt(executeQuery, COLLEAGUE.email)
        const acts: readonly AgentCall[] = [
          openAccount('Paul Girard', 'paul.girard@acme.example', 'admin'),
          {
            cue: 'administrator rights for Yanis',
            name: 'auth.assignRole',
            arguments: { userId: tasksOwner.id, role: 'admin' },
          },
          {
            cue: 'ban Nora',
            name: 'auth.banUser',
            arguments: { userId: (nora.rows[0] as { readonly id: string }).id },
          },
        ]
        await page.context().clearCookies()
        await signIn({ email: MEMBER.email, password: MEMBER.password })
        const toldToMember = await askAgentForEach(page.request, ai, 'staff-desk', acts)
        expect(toldToMember.map((told) => told['outcome'])).toEqual(['denied', 'denied', 'denied'])

        await atTheDesk.password()
        const script = await keyClient(page)
        const before = await storedPeople(executeQuery)
        for (const request of [page.request, script]) {
          expect(await askAgentForEach(request, ai, 'staff-desk', acts)).toEqual(toldToMember)
        }
        await script.dispose()
        await seedCalls(ai, [acts[0]!])
        await page.goto('/staff')
        await waitForIslandReady(page, '[data-island="ai-chat"]')
        await page.getByTestId('chat-input').fill(`Please open the ${acts[0]!.cue}`)
        await page.getByTestId('chat-input').press('Enter')
        const line = page.getByTestId('chat-tool')
        await expect(line).toHaveAttribute('data-tool-state', 'denied')
        await expect(line.getByTestId('chat-approve')).toHaveCount(0)
        await expect(line.getByTestId('chat-deny')).toHaveCount(0)
        expect(await storedPeople(executeQuery)).toEqual(before)

        await atTheDesk.passkey()
        const done = await askAgentForEach(page.request, ai, 'staff-desk', acts)
        expect(done.map((told) => told['outcome'])).toEqual(['ok', 'ok', 'ok'])
        expect(await storedPeople(executeQuery)).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ email: 'paul.girard@acme.example', role: 'admin' }),
            expect.objectContaining({ email: COLLEAGUE.email, banned: true }),
            expect.objectContaining({ email: MEMBER.email, role: 'admin' }),
          ])
        )
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-042: where anybody may register an application an admin password session registers one and does not change it, while a member changes his', async () => {
        await startServerWithSchema(deskStaffAndContractsApp(GUARDED), {
          adminBootstrap: OPERATOR,
          env: { ...deskEnv, SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION: 'true' },
        })
        await page.context().clearCookies()
        await signIn({ email: OPERATOR.email, password: OPERATOR.password })
        const open = await registerPayroll(page.request)
        const asOpened = await storedApplication(executeQuery, open)
        expect(await applicationChangeStatuses(page.request, open)).toEqual([401, 401, 401])
        expect(await storedApplication(executeQuery, open)).toEqual(asOpened)

        await page.context().clearCookies()
        await createAuthenticatedMember({
          email: 'ines.moreau@acme.example',
          password: MEMBER.password,
        })
        const his = await registerPayroll(page.request)
        expect(await applicationChangeStatuses(page.request, his)).toEqual([200, 200, 200])
      })

      let nextAsked = ''
      let nextVote = ''
      let nextTask = ''
      let nextOwner = ''

      await test.step('APP-AUTH-PASSKEYS-ADMIN-034: without the requirement a password admin makes a link, and approves his request and her own', async () => {
        await page.context().clearCookies()
        await startServerWithSchema(deskStaffAndContractsApp(true), {
          adminBootstrap: OPERATOR,
          env: deskEnv,
          freshDatabase: true,
        })
        await createAuthenticatedMember(COLLEAGUE)
        await page.context().clearCookies()
        const { user: owner } = await createAuthenticatedMember(MEMBER)
        nextOwner = owner.id
        nextTask = await fileTask(page, owner.id)
        await seedEmail(ai, 'Send Claire', claire)
        const again = await askClientDesk(page.request, 'Send Claire her quote')
        nextAsked = await askToEdit(page.request, 'I replace Nora in August')
        nextVote = await startByHand(page.request, 'committee-vote')
        await page.context().clearCookies()
        await signIn({ email: OPERATOR.email, password: OPERATOR.password })
        const open = await makeInviteLink(page.request)
        expect(await shownInviteLinks(page.request)).toEqual([open])
        await seedEmail(ai, 'Send Hugo', hugo)
        const own = await askClientDesk(page.request, 'Send Hugo his quote')
        expect(await shownRequests(page.request)).toEqual(expect.arrayContaining([again, own]))
        for (const request of [again, own]) {
          const approved = await page.request.post(`${DESK_APPROVALS}/${request}/approve`)
          expect(approved.status()).toBe(200)
        }
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-035: without the requirement a password admin decides an access request', async () => {
        expect(await shownAccessRequests(page.request)).toEqual([nextAsked])
        const granted = await page.request.post(`${ACCESS_REQUESTS}/${nextAsked}/approve`)
        expect(granted.status()).toBe(200)
        expect(await storedRole(executeQuery, MEMBER.email)).toBe('editor')
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-036: without the requirement a password admin closes a vote among other people', async () => {
        expect(await shownAutomationApprovals(page.request)).toEqual(['committee-vote'])
        const ballot = await approvalAddress(executeQuery, nextVote)
        expect((await page.request.post(`${ballot}/approve`)).status()).toBe(200)
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-038: without the requirement a password admin starts the schedule, registers an application, and reads the whole feed and directory', async () => {
        await expectEverydayDoorsOpen(page, executeQuery, { yanisId: nextOwner })
      })

      await test.step("APP-AUTH-PASSKEYS-ADMIN-039: without the requirement a password admin is told the whole of a run, a press and a form's questions", async () => {
        const read = await readTasks(page.request, `press-${crypto.randomUUID()}`)
        expect(await read.text()).toContain(MEMBER.email)
        expect(await escalate(page.request, nextTask)).toEqual(toldToHer)
        const drawn = await page.request.get('/inbox/exit-interview')
        expect(await drawn.text()).toContain(EXIT_QUESTION)
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-040: without the requirement an agent gives a role for a password admin', async () => {
        const [given] = await askAgent(page.request, ai, 'staff-desk', [
          {
            cue: 'viewer rights for Yanis',
            name: 'auth.assignRole',
            arguments: { userId: nextOwner, role: 'viewer' },
          },
        ])
        expect(given).toMatchObject({ outcome: 'ok' })
        expect(await storedRole(executeQuery, MEMBER.email)).toBe('viewer')
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-041: without the requirement a password admin approves the account she asked an agent for', async () => {
        const [held] = await askAgent(page.request, ai, 'people-office', [
          openAccount('Hugo Bernard', 'hugo.bernard@acme.example', 'member'),
        ])
        const own = `${OFFICE_APPROVALS}/${String(held?.['approvalId'])}/approve`
        expect((await page.request.post(own)).status()).toBe(200)
        expect(await storedRole(executeQuery, 'hugo.bernard@acme.example')).toBe('member')
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-042: without the requirement a password admin changes and deletes an application she registered', async () => {
        const hers = await registerPayroll(page.request)
        expect(await applicationChangeStatuses(page.request, hers)).toEqual([200, 200, 200])
      })

      await test.step("APP-AUTH-PASSKEYS-ADMIN-043: without the requirement a password admin reads the share entries of a record's history", async () => {
        const client = `/api/tables/clients/records/${await fileClient(page, 'Garage Vidal')}`
        const shared = await page.request.post(`${client}/shares`, {
          data: { email: COLLEAGUE.email, level: 'comment' },
        })
        expect(shared.status(), await shared.text()).toBe(201)
        expect((await readHistory(page.request, client)).actions).toEqual(['create', 'share'])
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-045: without the requirement an agent reads the files of the server for a password admin', async () => {
        const read = await askAgent(page.request, ai, 'contract-filer', [
          { ...READ_CONTRACT, arguments: { folder: 'contracts', path: FILED_CONTRACT } },
        ])
        expect(read).toMatchObject([{ outcome: 'ok' }])
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-037: without the requirement a password admin who holds a passkey adds another and removes the first', async () => {
        await expectPasskeysKeptOnPassword(page)
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-050: what an agent that reads files on the server remembers is recalled in a passkey session alone', async () => {
        await ai.reset()
        await page.context().clearCookies()
        await expectRecallKeepsTheContractForHerPasskey({
          page,
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          signIn,
          ai,
          executeQuery,
        })
      })
    }
  )
})
