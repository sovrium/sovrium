/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { request as playwrightRequest } from '@playwright/test'
import { countRunsByName, expect, test } from '@/specs/fixtures'
import { getLatestRunByName } from '@/specs/fixtures/automations'
import { captureCliCommand } from '@/specs/fixtures/cli'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for the webhook trigger's `auth: { type: session }` and `trigger.user`
 *
 * Source story: docs/user-stories/as-developer/automations/triggers/webhook-session.md
 * Schema: src/domain/models/app/automations/trigger/webhook.ts (`auth.type: 'session'`,
 *         `auth.requiredRole`)
 *
 * The webhook route judges the caller (`webhook-caller.ts`) and the run context carries
 * `trigger.user`.
 *
 * Why it exists: a deploy intake is a webhook a CLI calls with a user's API key.
 * The four existing modes check a STATIC secret shared with one sender, so they
 * cannot say WHICH user called, and the run's record writes cannot be
 * attributed. `session` checks an identity instead — a Sovrium session cookie or
 * an `x-api-key` minted through `auth.apiKeys` — and hands the run the caller as
 * `trigger.user`.
 *
 * Two properties are load-bearing, and each criterion is written so a broken
 * implementation fails it rather than passing vacuously:
 *
 * - **A refusal is a 404 with no run row.** Every refusal is paired with a
 *   positive control on the SAME webhook that answers 200 and leaves exactly one
 *   run, so a 404 can only be the gate, never a missing route.
 * - **The body cannot impersonate the caller.** Body scalars are flattened into
 *   `trigger.data`, where the body wins on a key collision; `trigger.user` is a
 *   top-level key the body never reaches. -005 posts a forged `user` object and
 *   asserts both the gate and the attribution ignore it.
 *
 * Every keyed call runs through a FRESH `playwrightRequest.newContext()` (an
 * empty cookie jar), so a 200 there is attributable to the key alone.
 */

const AUTH = {
  strategies: [{ type: 'emailAndPassword' }],
  apiKeys: true,
} as const

/**
 * A deployments log. `caller_id` / `caller_role` are written from
 * `{{trigger.user.*}}`; `created_by` proves which actor `runAs: triggering-user`
 * attributed the write to.
 */
const DEPLOYMENTS_TABLE = {
  id: 1,
  name: 'deployments',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' },
    { id: 2, name: 'caller_id', type: 'single-line-text' },
    { id: 3, name: 'caller_role', type: 'single-line-text' },
    { id: 4, name: 'created_by', type: 'created-by' },
  ],
} as const

const recordDeployment = {
  name: 'recordDeployment',
  type: 'record',
  operator: 'create',
  props: {
    table: 'deployments',
    data: {
      title: '{{trigger.data.body.title}}',
      caller_id: '{{trigger.user.id}}',
      caller_role: '{{trigger.user.role}}',
    },
    runAs: 'triggering-user',
  },
} as const

const DEPLOY_INTAKE_APP = {
  name: 'deploy-intake',
  auth: AUTH,
  tables: [DEPLOYMENTS_TABLE],
  automations: [
    {
      name: 'deploy',
      trigger: { type: 'webhook', method: 'POST', auth: { type: 'session' } },
      actions: [recordDeployment],
    },
    {
      name: 'promote',
      trigger: {
        type: 'webhook',
        method: 'POST',
        auth: { type: 'session', requiredRole: 'admin' },
      },
      actions: [recordDeployment],
    },
    {
      name: 'public-ping',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [recordDeployment],
    },
  ],
} as const

/**
 * A deploy intake whose run writes the caller's email and name as well
 * (APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-008), the way a release note
 * addresses the person who shipped.
 */
const DEPLOY_SIGNED_APP = {
  name: 'deploy-intake',
  auth: AUTH,
  tables: [
    {
      id: 1,
      name: 'signed_deployments',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'caller_id', type: 'single-line-text' },
        { id: 3, name: 'caller_role', type: 'single-line-text' },
        { id: 4, name: 'caller_email', type: 'single-line-text' },
        { id: 5, name: 'caller_name', type: 'single-line-text' },
      ],
    },
  ],
  automations: [
    {
      name: 'deploy',
      trigger: { type: 'webhook', method: 'POST', auth: { type: 'session' } },
      actions: [
        {
          name: 'recordDeployment',
          type: 'record',
          operator: 'create',
          props: {
            table: 'signed_deployments',
            data: {
              title: '{{trigger.data.body.title}}',
              caller_id: '{{trigger.user.id}}',
              caller_role: '{{trigger.user.role}}',
              caller_email: '{{trigger.user.email}}',
              caller_name: '{{trigger.user.name}}',
            },
          },
        },
      ],
    },
  ],
} as const

const ADMIN = {
  name: 'Ines Carvalho',
  email: 'ines.carvalho@example.com',
  password: 'MarbleOrbit3!',
} as const

const MEMBER = {
  name: 'Kofi Mensah',
  email: 'kofi.mensah@example.com',
  password: 'HarborLantern9!',
} as const

interface DeploymentRow {
  readonly title: string
  readonly caller_id: string | null
  readonly caller_role: string | null
  readonly created_by: string
}

/** Origin of the server this test booted, for cookie-free request contexts. */
const originOf = async (page: Page): Promise<string> => {
  await page.goto('/')
  return new URL(page.url()).origin
}

/** A request context with its own empty cookie jar — no session can leak in. */
const cookieless = (origin: string): Promise<APIRequestContext> =>
  playwrightRequest.newContext({ baseURL: origin })

/** Mint an API key as the user whose session the browser context holds. */
const expectKeyMinted = async (page: Page, name: string): Promise<string> => {
  const response = await page.request.post('/api/auth/api-key/create', { data: { name } })
  expect(response.status()).toBe(200)
  return ((await response.json()) as { readonly key: string }).key
}

const deploymentsTitled = async (
  executeQuery: ExecuteQueryFn,
  title: string
): Promise<readonly DeploymentRow[]> => {
  const result = await executeQuery(
    'SELECT title, caller_id, caller_role, created_by FROM deployments WHERE title = $1',
    [title]
  )
  return result.rows as readonly DeploymentRow[]
}

const webhookUrl = (automation: string): string => `/api/automations/${automation}/webhook`

/** The canonical origin of a public deployment: an https `BASE_URL` arms the cross-site guard. */
const PUBLIC_ORIGIN = 'https://letters.atelier.example'

/** A one-automation YAML block whose webhook trigger carries `auth`. */
const sessionWebhookYaml = (auth: string): string =>
  [
    'automations:',
    '  - name: deploy',
    '    trigger:',
    '      type: webhook',
    '      method: POST',
    `      auth: ${auth}`,
    '    actions:',
    '      - name: noop',
    '        type: code',
    '        operator: runTypescript',
    '        props:',
    "          code: 'async function execute() { return {} }'",
    '',
  ].join('\n')

/** A help desk whose CLI looks up and closes a ticket through two session webhooks. */
const TICKET_OWN = { field: 'owner_id', operator: 'eq' as const, value: '$currentUser.id' }
const TICKET_DESK_APP = {
  name: 'help-desk',
  auth: AUTH,
  tables: [
    {
      id: 1,
      name: 'tickets',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'status', type: 'single-line-text' },
        { id: 3, name: 'owner_id', type: 'single-line-text' },
      ],
      permissions: { read: 'authenticated', update: 'authenticated' },
      rowLevelPermissions: { read: { when: TICKET_OWN }, write: { when: TICKET_OWN } },
    },
  ],
  automations: [
    {
      name: 'ticket-lookup',
      trigger: { type: 'webhook', method: 'POST', auth: { type: 'session' } },
      actions: [
        {
          name: 'read',
          type: 'record',
          operator: 'read',
          props: { table: 'tickets', id: '{{trigger.data.body.id}}' },
        },
        {
          name: 'answer',
          type: 'webhook',
          operator: 'response',
          props: { status: 200, body: { title: '{{steps.read.record.title}}' } },
        },
      ],
    },
    {
      name: 'ticket-close',
      trigger: { type: 'webhook', method: 'POST', auth: { type: 'session' } },
      actions: [
        {
          name: 'close',
          type: 'record',
          operator: 'update',
          props: {
            table: 'tickets',
            filter: {
              conditions: [{ field: 'id', operator: 'equals', value: '{{trigger.data.body.id}}' }],
            },
            data: { status: 'closed' },
          },
        },
      ],
    },
  ],
}

/**
 * A fleet control plane taking node reports (SESSION-010 to -012). Each node
 * calls with the API key of its own account, which holds the `node` role: not
 * the admin, and not the role a sign-up receives. The reports table grants the
 * node role nothing, on purpose — a grant would also open the records API to
 * it. `node-report` runs as the system for such a caller (`runAs: system`);
 * `node-report-as-caller` is its twin without the option, the control that
 * runs as the node's own account and so cannot write. `node-report-queued`
 * declares the same option on a webhook answering `202` before its run
 * (SESSION-014).
 */
const NODE_ROLE = 'node'
const nodeReportStep = {
  name: 'store',
  type: 'record',
  operator: 'create',
  props: {
    table: 'node_reports',
    data: { hostname: '{{trigger.data.body.hostname}}', reported_by: '{{trigger.user.id}}' },
  },
} as const
const NODE_REPORT_APP = {
  name: 'fleet-control',
  auth: { ...AUTH, roles: [{ name: NODE_ROLE, level: 30 }] },
  tables: [
    {
      id: 1,
      name: 'node_reports',
      fields: [
        { id: 1, name: 'hostname', type: 'single-line-text' },
        { id: 2, name: 'reported_by', type: 'single-line-text' },
      ],
      permissions: { read: ['admin'], create: ['admin'] },
    },
  ],
  automations: [
    {
      name: 'node-report',
      trigger: {
        type: 'webhook',
        method: 'POST',
        auth: { type: 'session', requiredRole: NODE_ROLE, runAs: 'system' },
      },
      actions: [nodeReportStep],
    },
    {
      name: 'node-report-as-caller',
      trigger: {
        type: 'webhook',
        method: 'POST',
        auth: { type: 'session', requiredRole: NODE_ROLE },
      },
      actions: [nodeReportStep],
    },
    {
      name: 'node-report-queued',
      trigger: {
        type: 'webhook',
        method: 'POST',
        respondImmediately: true,
        auth: { type: 'session', requiredRole: NODE_ROLE, runAs: 'system' },
      },
      actions: [nodeReportStep],
    },
  ],
} as const

const FLEET_NODE = {
  name: 'Fleet node 01',
  email: 'fleet-node-01@cloud.example',
  password: 'FleetNode01-Report!',
} as const

const reportsFrom = async (
  executeQuery: ExecuteQueryFn,
  hostname: string
): Promise<ReadonlyArray<{ readonly reported_by: string }>> =>
  (await executeQuery('SELECT reported_by FROM node_reports WHERE hostname = $1', [hostname]))
    .rows as ReadonlyArray<{ readonly reported_by: string }>

/** The ids of the runs the signed-in caller of `request` is listed, on both list routes. */
const listedRunIds = async (
  request: APIRequestContext,
  automation: string
): Promise<{ readonly all: readonly string[]; readonly byName: readonly string[] }> => {
  const all = await request.get('/api/automations/runs')
  const byName = await request.get(`/api/automations/${automation}/runs`)
  expect(all.status()).toBe(200)
  expect(byName.status()).toBe(200)
  const { runs } = (await all.json()) as { readonly runs: readonly { readonly id: string }[] }
  const named = (await byName.json()) as readonly { readonly id: string }[]
  return { all: runs.map((run) => run.id), byName: named.map((run) => run.id) }
}

test.describe('US-AUTOMATIONS-TRIGGERS-WEBHOOK-SESSION: a webhook that only signed-in callers can run, and that knows who called', () => {
  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-001: an anonymous caller or an unknown key gets 404 and no run, while a signed-in caller runs it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a deploy intake behind auth: session, and a member holding a key
      await startServerWithSchema(DEPLOY_INTAKE_APP)
      await signUp(MEMBER)
      const memberKey = await expectKeyMinted(page, 'Kofi laptop CLI')
      const caller = await cookieless(await originOf(page))

      // WHEN: an anonymous client posts to it
      const anonymous = await caller.post(webhookUrl('deploy'), { data: { title: 'anonymous' } })

      // THEN: the webhook does not acknowledge itself, and nothing ran
      expect(anonymous.status()).toBe(404)

      // WHEN: a client presents a key nobody minted
      const forged = await caller.post(webhookUrl('deploy'), {
        headers: { 'x-api-key': 'sk_not_a_real_key_0000000000000000' },
        data: { title: 'forged key' },
      })

      // THEN: the same 404, and still nothing ran
      expect(forged.status()).toBe(404)
      expect(await countRunsByName(executeQuery, 'deploy')).toBe(0)
      expect(await deploymentsTitled(executeQuery, 'anonymous')).toHaveLength(0)
      expect(await deploymentsTitled(executeQuery, 'forged key')).toHaveLength(0)

      // WHEN: the member calls the same webhook with their key (positive control)
      const signedIn = await caller.post(webhookUrl('deploy'), {
        headers: { 'x-api-key': memberKey },
        data: { title: 'crm 2026-10-08' },
      })

      // THEN: it runs — exactly one run, so the 404s above were the gate
      expect(signedIn.status()).toBe(200)
      expect(await countRunsByName(executeQuery, 'deploy')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-002: a call with a member API key runs as that member, trigger.user names them and runAs triggering-user writes as them',
    { tag: ['@spec', '@domain:automations'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a deploy intake behind auth: session, and a member holding a key
      await startServerWithSchema(DEPLOY_INTAKE_APP)
      const member = await signUp(MEMBER)
      const memberKey = await expectKeyMinted(page, 'Kofi laptop CLI')
      const caller = await cookieless(await originOf(page))

      // WHEN: the member deploys through the webhook with their key alone
      const response = await caller.post(webhookUrl('deploy'), {
        headers: { 'x-api-key': memberKey },
        data: { title: 'crm 2026-10-08 09:15' },
      })
      expect(response.status()).toBe(200)

      // THEN: the run saw the member as trigger.user, with their role
      const rows = await deploymentsTitled(executeQuery, 'crm 2026-10-08 09:15')
      expect(rows).toHaveLength(1)
      expect(rows[0]!.caller_id).toBe(member.user.id)
      expect(rows[0]!.caller_role).toBe('member')

      // AND: the record write is attributed to the member, not the system actor
      expect(rows[0]!.created_by).toBe(member.user.id)
      expect(rows[0]!.created_by).not.toBe('system')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-003: a call carrying a session cookie runs as the signed-in user',
    { tag: ['@spec', '@domain:automations'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a deploy intake behind auth: session, and a member signed in in the browser
      await startServerWithSchema(DEPLOY_INTAKE_APP)
      const member = await signUp(MEMBER)

      // WHEN: the browser posts to the webhook with its session cookie
      const response = await page.request.post(webhookUrl('deploy'), {
        data: { title: 'deployed from the console' },
      })

      // THEN: it runs, and the run names the signed-in user
      expect(response.status()).toBe(200)
      const rows = await deploymentsTitled(executeQuery, 'deployed from the console')
      expect(rows).toHaveLength(1)
      expect(rows[0]!.caller_id).toBe(member.user.id)
      expect(rows[0]!.created_by).toBe(member.user.id)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-004: requiredRole admin refuses a member with 404 and no run, and runs for an admin',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      page,
      startServerWithSchema,
      signUp,
      signOut,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: a promote webhook that requires admin, an admin and a member, each with a key
      await startServerWithSchema(DEPLOY_INTAKE_APP)
      const admin = await createAuthenticatedAdmin(ADMIN)
      const adminKey = await expectKeyMinted(page, 'Ines release CLI')
      await signOut()
      await signUp(MEMBER)
      const memberKey = await expectKeyMinted(page, 'Kofi laptop CLI')
      const caller = await cookieless(await originOf(page))

      // WHEN: the member calls the admin-only webhook with a valid key
      const refused = await caller.post(webhookUrl('promote'), {
        headers: { 'x-api-key': memberKey },
        data: { title: 'promote by member' },
      })

      // THEN: the webhook does not acknowledge itself to them, and nothing ran
      expect(refused.status()).toBe(404)
      expect(await countRunsByName(executeQuery, 'promote')).toBe(0)

      // WHEN: the admin calls it (positive control)
      const admitted = await caller.post(webhookUrl('promote'), {
        headers: { 'x-api-key': adminKey },
        data: { title: 'promote by admin' },
      })

      // THEN: it runs once, as the admin
      expect(admitted.status()).toBe(200)
      expect(await countRunsByName(executeQuery, 'promote')).toBe(1)
      const rows = await deploymentsTitled(executeQuery, 'promote by admin')
      expect(rows).toHaveLength(1)
      expect(rows[0]!.caller_id).toBe(admin.user.id)
      expect(rows[0]!.caller_role).toBe('admin')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-005: a user object posted in the body neither passes the role gate nor changes trigger.user',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      page,
      startServerWithSchema,
      signUp,
      signOut,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: an admin and a member, the member holding a key
      await startServerWithSchema(DEPLOY_INTAKE_APP)
      const admin = await createAuthenticatedAdmin(ADMIN)
      await signOut()
      const member = await signUp(MEMBER)
      const memberKey = await expectKeyMinted(page, 'Kofi laptop CLI')
      const caller = await cookieless(await originOf(page))
      const forgedUser = { id: admin.user.id, role: 'admin' }

      // WHEN: the member posts a forged admin user to the admin-only webhook
      const promote = await caller.post(webhookUrl('promote'), {
        headers: { 'x-api-key': memberKey },
        data: { title: 'forged promote', user: forgedUser },
      })

      // THEN: the gate judged the key, not the body — 404 and no run
      expect(promote.status()).toBe(404)
      expect(await countRunsByName(executeQuery, 'promote')).toBe(0)

      // WHEN: the member posts the same forged user to the open session webhook
      const deploy = await caller.post(webhookUrl('deploy'), {
        headers: { 'x-api-key': memberKey },
        data: { title: 'forged deploy', user: forgedUser },
      })
      expect(deploy.status()).toBe(200)

      // THEN: trigger.user is still the member, and the write is still theirs
      const rows = await deploymentsTitled(executeQuery, 'forged deploy')
      expect(rows).toHaveLength(1)
      expect(rows[0]!.caller_id).toBe(member.user.id)
      expect(rows[0]!.caller_role).toBe('member')
      expect(rows[0]!.created_by).toBe(member.user.id)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-006: a webhook without auth still names a caller who presents a key, and names nobody for an anonymous call or a call carrying only a session cookie',
    { tag: ['@spec', '@domain:automations'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a public webhook (no auth block) and a member holding a key
      await startServerWithSchema(DEPLOY_INTAKE_APP)
      const member = await signUp(MEMBER)
      const memberKey = await expectKeyMinted(page, 'Kofi laptop CLI')
      const caller = await cookieless(await originOf(page))

      // WHEN: the member calls it with their key, and an anonymous client calls it too
      const keyed = await caller.post(webhookUrl('public-ping'), {
        headers: { 'x-api-key': memberKey },
        data: { title: 'ping with key' },
      })
      const anonymous = await caller.post(webhookUrl('public-ping'), {
        data: { title: 'ping without key' },
      })

      // AND: the member's browser calls it too, carrying her session cookie,
      // as it would when a page on any site links to it
      const withCookie = await page.request.post(webhookUrl('public-ping'), {
        data: { title: 'ping with cookie' },
      })

      // THEN: all three run — the webhook stays public
      expect(keyed.status()).toBe(200)
      expect(anonymous.status()).toBe(200)
      expect(withCookie.status()).toBe(200)

      // AND: the keyed run names the member; the anonymous run names nobody
      const withKey = await deploymentsTitled(executeQuery, 'ping with key')
      expect(withKey).toHaveLength(1)
      expect(withKey[0]!.caller_id).toBe(member.user.id)
      const withoutKey = await deploymentsTitled(executeQuery, 'ping without key')
      expect(withoutKey).toHaveLength(1)
      expect(withoutKey[0]!.caller_id ?? '').toBe('')
      expect(withoutKey[0]!.created_by).toBe('system')

      // AND: the cookie names nobody either: only a session webhook takes its
      // caller from a session cookie, so a link cannot make her the run's author
      const cookieOnly = await deploymentsTitled(executeQuery, 'ping with cookie')
      expect(cookieOnly).toHaveLength(1)
      expect(cookieOnly[0]!.caller_id ?? '').toBe('')
      expect(cookieOnly[0]!.created_by).toBe('system')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-007: validate refuses a session webhook in an app without auth and a requiredRole on another auth type',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: two configs that cannot work — a session webhook where nobody can
      // sign in, and a role requirement on a shared-secret webhook
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-webhook-session-'))
      const noAuth = join(dir, 'no-auth.yaml')
      const roleOnBearer = join(dir, 'role-on-bearer.yaml')
      const valid = join(dir, 'valid.yaml')
      const withAuth = 'auth:\n  strategies:\n    - type: emailAndPassword\n  apiKeys: true\n'
      await writeFile(noAuth, `name: deploy-intake\n${sessionWebhookYaml('{ type: session }')}`)
      await writeFile(
        roleOnBearer,
        `name: deploy-intake\n${withAuth}${sessionWebhookYaml('{ type: bearer, token: $env.DEPLOY_TOKEN, requiredRole: admin }')}`
      )
      await writeFile(
        valid,
        `name: deploy-intake\n${withAuth}${sessionWebhookYaml('{ type: session, requiredRole: admin }')}`
      )
      try {
        // WHEN: the operator validates each
        const noAuthResult = await captureCliCommand('validate', [noAuth])
        const roleResult = await captureCliCommand('validate', [roleOnBearer])
        const validResult = await captureCliCommand('validate', [valid])

        // THEN: both broken configs are refused, each naming what is wrong
        expect(noAuthResult.exitCode).toBe(1)
        expect(`${noAuthResult.stdout}\n${noAuthResult.stderr}`).toContain('session')
        expect(roleResult.exitCode).toBe(1)
        expect(`${roleResult.stdout}\n${roleResult.stderr}`).toContain('requiredRole')

        // AND: the well-formed session webhook validates (positive control)
        expect(validResult.exitCode).toBe(0)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-008: the run reads the caller’s email and name on trigger.user beside the id and role',
    { tag: ['@spec', '@domain:automations'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a deploy intake behind auth: session whose run notes the caller
      // by email and name, and a member holding a key
      await startServerWithSchema(DEPLOY_SIGNED_APP)
      const member = await signUp(MEMBER)
      const memberKey = await expectKeyMinted(page, 'Kofi laptop CLI')
      const caller = await cookieless(await originOf(page))

      // WHEN: the member deploys through the webhook with their key alone
      const response = await caller.post(webhookUrl('deploy'), {
        headers: { 'x-api-key': memberKey },
        data: { title: 'crm 2026-10-14 08:40' },
      })
      expect(response.status()).toBe(200)

      // THEN: the run read the member whole — id and role, and the email and the name a release
      // note can address
      const result = await executeQuery(
        'SELECT caller_id, caller_role, caller_email, caller_name FROM signed_deployments WHERE title = $1',
        ['crm 2026-10-14 08:40']
      )
      expect(result.rows).toEqual([
        {
          caller_id: member.user.id,
          caller_role: 'member',
          caller_email: MEMBER.email,
          caller_name: MEMBER.name,
        },
      ])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-009: a session webhook runs as its caller, started by hand, so a member reads and changes only her own tickets and a hidden one answers as one that does not exist',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: a help desk whose CLI looks up and closes a ticket through two
      // session webhooks; each member reads and changes only the tickets she owns
      await startServerWithSchema(TICKET_DESK_APP as never)
      const { user: nadia } = await createAuthenticatedMember({
        email: 'nadia@verdier.example',
        password: 'Pass123!',
      })
      await executeQuery(
        `INSERT INTO tickets (id, title, status, owner_id) VALUES
          (1, 'Printer jams on floor 2', 'open', $1),
          (2, 'Payroll export for the board', 'open', 'omar')`,
        [nadia.id]
      )
      const call = async (automation: string, id: number) => {
        const response = await request.post(webhookUrl(automation), { data: { id } })
        return { status: response.status(), body: await response.text() }
      }

      // WHEN: Nadia looks up a ticket that does not exist, then Omar's
      const missing = await call('ticket-lookup', 999)
      const hidden = await call('ticket-lookup', 2)

      // THEN: both answer alike, and nothing of Omar's ticket reaches her
      expect(hidden.status).toBe(missing.status)
      expect(hidden.status).not.toBe(200)
      expect(hidden.body).not.toContain('Payroll')

      // AND: the run on Omar's ticket is hers to read, and its detail says Resource not found
      const run = await getLatestRunByName(executeQuery, 'ticket-lookup')
      const detail = (await (await request.get(`/api/automations/runs/${run.id}`)).json()) as {
        steps?: Array<{ name: string; error?: string }>
      }
      expect(detail.steps?.find((step) => step.name === 'read')?.error).toBe('Resource not found')

      // WHEN: she closes Omar's ticket
      await call('ticket-close', 2)

      // THEN: it stays open
      const omar = await executeQuery('SELECT status FROM tickets WHERE id = 2')
      expect(omar.rows[0]?.['status']).toBe('open')

      // WHEN (control): she looks up and closes her own ticket
      const own = await call('ticket-lookup', 1)
      await call('ticket-close', 1)

      // THEN (control): its title comes back and it is closed
      expect(own.status).toBe(200)
      expect(JSON.parse(own.body)).toEqual({ title: 'Printer jams on floor 2' })
      const hers = await executeQuery('SELECT status FROM tickets WHERE id = 1')
      expect(hers.rows[0]?.['status']).toBe('closed')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-010: a session webhook declaring runAs system runs as the system for a caller presenting an API key, writing where its role holds no grant, while trigger.user names the caller and only an admin reads the run',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      adminCreateUser,
      createApiKey,
      signIn,
      signOut,
      executeQuery,
    }) => {
      // GIVEN: the fleet control plane, an admin, and the node's own account —
      // holding the node role, signed in once to mint its key
      await startServerWithSchema(NODE_REPORT_APP)
      await createAuthenticatedAdmin(ADMIN)
      const node = await adminCreateUser({ ...FLEET_NODE, role: NODE_ROLE })
      expect(node.user.role).toBe(NODE_ROLE)
      await signOut()
      await signIn({ email: FLEET_NODE.email, password: FLEET_NODE.password })
      const nodeKey = (await createApiKey({ name: 'fleet-node-01' })).key
      const machine = await cookieless(await originOf(page))

      // WHEN: the node reports with its key alone
      const reported = await machine.post(webhookUrl('node-report'), {
        headers: { 'x-api-key': nodeKey },
        data: { hostname: 'par-node-01' },
      })

      // THEN: the run acted as the system: the report is stored although the
      // node role holds no grant on the table, attributed to the node by trigger.user
      expect(reported.status()).toBe(200)
      expect(await reportsFrom(executeQuery, 'par-node-01')).toEqual([
        { reported_by: node.user.id },
      ])
      expect(await countRunsByName(executeQuery, 'node-report')).toBe(1)

      // AND (control): the twin without runAs runs as the node's account, which
      // may not write there — so the stored report above is the option at work
      await machine.post(webhookUrl('node-report-as-caller'), {
        headers: { 'x-api-key': nodeKey },
        data: { hostname: 'par-node-02' },
      })
      expect(await reportsFrom(executeQuery, 'par-node-02')).toEqual([])

      // AND: the same key still opens nothing on the records API
      expect(
        (
          await machine.get('/api/tables/node_reports/records', {
            headers: { 'x-api-key': nodeKey },
          })
        ).status()
      ).toBe(404)

      // AND: the run is not the node's to read, through its key or its session
      const run = await getLatestRunByName(executeQuery, 'node-report')
      expect(
        (
          await machine.get(`/api/automations/runs/${run.id}`, {
            headers: { 'x-api-key': nodeKey },
          })
        ).status()
      ).toBe(404)
      expect((await request.get(`/api/automations/runs/${run.id}`)).status()).toBe(404)

      // AND: an admin reads it
      await signOut()
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      expect((await request.get(`/api/automations/runs/${run.id}`)).status()).toBe(200)
      await machine.dispose()
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-011: a session webhook declaring runAs system still runs as the person for a caller signed in with a session cookie, with or without a key beside it',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      adminCreateUser,
      createApiKey,
      signIn,
      signOut,
      executeQuery,
    }) => {
      // GIVEN: the fleet control plane, and the node's account signed in by
      // cookie in this browser, holding a key as well
      await startServerWithSchema(NODE_REPORT_APP)
      await createAuthenticatedAdmin(ADMIN)
      const node = await adminCreateUser({ ...FLEET_NODE, role: NODE_ROLE })
      await signOut()
      await signIn({ email: FLEET_NODE.email, password: FLEET_NODE.password })
      const nodeKey = (await createApiKey({ name: 'fleet-node-01' })).key

      // WHEN: the account reports through its session cookie, then through its
      // cookie with its key beside it
      await request.post(webhookUrl('node-report'), { data: { hostname: 'by-cookie' } })
      await request.post(webhookUrl('node-report'), {
        headers: { 'x-api-key': nodeKey },
        data: { hostname: 'by-cookie-and-key' },
      })

      // THEN: each run acted as the person, whose role may not write the
      // reports table, so neither report is stored
      expect(await reportsFrom(executeQuery, 'by-cookie')).toEqual([])
      expect(await reportsFrom(executeQuery, 'by-cookie-and-key')).toEqual([])

      // WHEN (control): the same key reports with no cookie
      const machine = await cookieless(await originOf(page))
      const keyAlone = await machine.post(webhookUrl('node-report'), {
        headers: { 'x-api-key': nodeKey },
        data: { hostname: 'by-key-alone' },
      })

      // THEN (control): that run acts as the system and the report is stored
      expect(keyAlone.status()).toBe(200)
      expect(await reportsFrom(executeQuery, 'by-key-alone')).toEqual([
        { reported_by: node.user.id },
      ])
      await machine.dispose()
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-012: validate refuses runAs system without a requiredRole, beside the role every sign-up receives, and on a webhook whose auth is not session',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: three configs that would let a caller who is not a dedicated
      // machine run as the system, and the well-formed node report
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-webhook-runas-'))
      const withRoles =
        'auth:\n  strategies:\n    - type: emailAndPassword\n  apiKeys: true\n  roles:\n    - name: node\n      level: 30\n'
      const configs = {
        noRole: '{ type: session, runAs: system }',
        signUpRole: '{ type: session, requiredRole: member, runAs: system }',
        bearer: '{ type: bearer, token: $env.REPORT_TOKEN, runAs: system }',
        valid: '{ type: session, requiredRole: node, runAs: system }',
      }
      const paths = Object.fromEntries(
        Object.keys(configs).map((name) => [name, join(dir, `${name}.yaml`)])
      ) as Record<keyof typeof configs, string>
      for (const [name, auth] of Object.entries(configs)) {
        await writeFile(
          paths[name as keyof typeof configs],
          `name: fleet-control\n${withRoles}${sessionWebhookYaml(auth)}`
        )
      }
      try {
        // WHEN: the operator validates each
        const noRole = await captureCliCommand('validate', [paths.noRole])
        const signUpRole = await captureCliCommand('validate', [paths.signUpRole])
        const bearer = await captureCliCommand('validate', [paths.bearer])
        const valid = await captureCliCommand('validate', [paths.valid])

        // THEN: each of the three is refused, naming runAs and the automation
        for (const [label, result] of [
          ['no requiredRole', noRole],
          ['the sign-up role', signUpRole],
          ['a bearer webhook', bearer],
        ] as const) {
          const output = `${result.stdout}\n${result.stderr}`
          expect(result.exitCode, `${label}: ${output}`).toBe(1)
          expect(output, label).toContain('runAs')
          expect(output, label).toContain('deploy')
        }
        // AND: the refusal beside the sign-up role names that role
        expect(`${signUpRole.stdout}\n${signUpRole.stderr}`).toContain('member')

        // AND (control): runAs system beside a dedicated machine role validates
        expect(valid.exitCode, `${valid.stdout}\n${valid.stderr}`).toBe(0)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-013: a run that a session cookie caller started on a webhook declaring runAs system, acting as her, is read by an admin only: she gets 404 on it and does not find it listed',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      adminCreateUser,
      signIn,
      signOut,
      executeQuery,
    }) => {
      // GIVEN: the fleet control plane, and the node's account signed in by cookie
      await startServerWithSchema(NODE_REPORT_APP)
      await createAuthenticatedAdmin(ADMIN)
      await adminCreateUser({ ...FLEET_NODE, role: NODE_ROLE })
      await signOut()
      await signIn({ email: FLEET_NODE.email, password: FLEET_NODE.password })

      // WHEN: she reports through her cookie, on the webhook declaring runAs
      // system and on its twin without the option
      await request.post(webhookUrl('node-report'), { data: { hostname: 'lyon-node-04' } })
      await request.post(webhookUrl('node-report-as-caller'), {
        data: { hostname: 'lyon-node-05' },
      })
      const run = await getLatestRunByName(executeQuery, 'node-report')
      const twinRun = await getLatestRunByName(executeQuery, 'node-report-as-caller')

      // THEN: the run of the webhook declaring runAs system answers 404 to her,
      // although it acted as her
      expect((await request.get(`/api/automations/runs/${run.id}`)).status()).toBe(404)

      // AND (control): the twin's run, started the same way, is hers to read
      expect((await request.get(`/api/automations/runs/${twinRun.id}`)).status()).toBe(200)

      // AND: neither list shows her the first run, while both show the twin's
      const mine = await listedRunIds(request, 'node-report')
      const mineTwin = await listedRunIds(request, 'node-report-as-caller')
      expect(mine.all).not.toContain(run.id)
      expect(mine.byName).toEqual([])
      expect(mine.all).toContain(twinRun.id)
      expect(mineTwin.byName).toEqual([twinRun.id])

      // AND: an admin reads the run and finds it listed
      await signOut()
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      expect((await request.get(`/api/automations/runs/${run.id}`)).status()).toBe(200)
      const admins = await listedRunIds(request, 'node-report')
      expect(admins.all).toContain(run.id)
      expect(admins.byName).toEqual([run.id])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-014: a session webhook answering immediately and declaring runAs system runs as the system for a caller presenting an API key, writing where its role holds no grant, and only an admin reads the run',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      adminCreateUser,
      createApiKey,
      signIn,
      signOut,
      executeQuery,
    }) => {
      // GIVEN: the fleet control plane, an admin, and the node's account
      // holding the node role and its own key
      await startServerWithSchema(NODE_REPORT_APP)
      await createAuthenticatedAdmin(ADMIN)
      const node = await adminCreateUser({ ...FLEET_NODE, role: NODE_ROLE })
      await signOut()
      await signIn({ email: FLEET_NODE.email, password: FLEET_NODE.password })
      const nodeKey = (await createApiKey({ name: 'fleet-node-07' })).key
      const machine = await cookieless(await originOf(page))

      // WHEN: the node reports with its key alone to the webhook answering
      // before its run
      const queued = await machine.post(webhookUrl('node-report-queued'), {
        headers: { 'x-api-key': nodeKey },
        data: { hostname: 'par-node-07' },
      })

      // THEN: the caller is answered 202 with the run's id
      expect(queued.status()).toBe(202)
      const { runId } = (await queued.json()) as { readonly runId: string }

      // AND: the run acted as the system: the report is stored although the
      // node role holds no grant on the table, attributed to the node
      await expect
        .poll(async () => reportsFrom(executeQuery, 'par-node-07'))
        .toEqual([{ reported_by: node.user.id }])

      // AND: the run is not the node's to read
      expect(
        (
          await machine.get(`/api/automations/runs/${runId}`, {
            headers: { 'x-api-key': nodeKey },
          })
        ).status()
      ).toBe(404)

      // AND: an admin reads it, completed
      await signOut()
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const detail = await request.get(`/api/automations/runs/${runId}`)
      expect(detail.status()).toBe(200)
      expect(((await detail.json()) as { readonly status: string }).status).toBe('completed')
      await machine.dispose()
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-015: on a public deployment, a signed-in visitor’s cookie-carrying GET to a webhook that another site sent is refused 403 and starts no run, while the same GET from the app’s own pages and a server-to-server call are served',
    { tag: ['@spec', '@domain:automations'] },
    async ({ page, request, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a public deployment whose newsletter unsubscribe link is a GET
      // webhook without auth, and a reader signed in to it
      await startServerWithSchema(
        {
          name: 'atelier-letters',
          auth: AUTH,
          tables: [
            {
              id: 1,
              name: 'unsubscriptions',
              fields: [{ id: 1, name: 'list', type: 'single-line-text' }],
            },
          ],
          automations: [
            {
              name: 'unsubscribe',
              trigger: { type: 'webhook', method: 'GET' },
              actions: [
                {
                  name: 'record',
                  type: 'record',
                  operator: 'create',
                  props: {
                    table: 'unsubscriptions',
                    data: { list: '{{trigger.data.query.list}}' },
                  },
                },
              ],
            },
          ],
        },
        { env: { BASE_URL: PUBLIC_ORIGIN } }
      )
      await signUp(MEMBER)
      const cookie = (await page.context().cookies())
        .map(({ name, value }) => `${name}=${value}`)
        .join('; ')
      const unsubscribe = (headers: Readonly<Record<string, string>>) =>
        request.get(`${webhookUrl('unsubscribe')}?list=weekly`, { headers })

      // WHEN: a page on another site makes her browser follow the link — a
      // top-level navigation the browser marks cross-site, with her cookie
      const crossSite = await unsubscribe({ cookie, 'sec-fetch-site': 'cross-site' })
      // AND: another site fetches it with her cookie and its own Origin
      const foreignOrigin = await unsubscribe({ cookie, origin: 'https://evil.example.com' })

      // THEN: both are refused before any run starts
      // 403 OK: a cross-site request refusal, the status every other route answers it with
      expect(crossSite.status()).toBe(403)
      // 403 OK: a cross-site request refusal, the status every other route answers it with
      expect(foreignOrigin.status()).toBe(403)
      expect(await countRunsByName(executeQuery, 'unsubscribe')).toBe(0)

      // AND: the same link followed from the app's own pages is served
      const sameOrigin = await unsubscribe({
        cookie,
        origin: PUBLIC_ORIGIN,
        'sec-fetch-site': 'same-origin',
      })
      expect(sameOrigin.status()).toBe(200)

      // AND: a mail server calling it with no cookie and no browser headers is served
      // (the request fixture shares the page's cookie jar, so the jar is emptied first)
      await page.context().clearCookies()
      const serverToServer = await unsubscribe({})
      expect(serverToServer.status()).toBe(200)

      // AND: exactly those two calls ran
      expect(await countRunsByName(executeQuery, 'unsubscribe')).toBe(2)
      const recorded = await executeQuery('SELECT list FROM unsubscriptions')
      expect(recorded.rows).toEqual([{ list: 'weekly' }, { list: 'weekly' }])
    }
  )

  test(
    "APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-016: on a public deployment, a signed-in visitor's cookie-carrying GET to a webhook that names neither an Origin nor a Sec-Fetch-Site is refused 403 and starts no run, while the same GET without the cookie is served",
    { tag: ['@spec', '@domain:automations'] },
    async ({ page, request, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a public deployment whose newsletter unsubscribe link is a GET
      // webhook without auth, and a reader signed in to it
      await startServerWithSchema(
        {
          name: 'atelier-letters',
          auth: AUTH,
          tables: [
            {
              id: 1,
              name: 'unsubscriptions',
              fields: [{ id: 1, name: 'list', type: 'single-line-text' }],
            },
          ],
          automations: [
            {
              name: 'unsubscribe',
              trigger: { type: 'webhook', method: 'GET' },
              actions: [
                {
                  name: 'record',
                  type: 'record',
                  operator: 'create',
                  props: {
                    table: 'unsubscriptions',
                    data: { list: '{{trigger.data.query.list}}' },
                  },
                },
              ],
            },
          ],
        },
        { env: { BASE_URL: PUBLIC_ORIGIN } }
      )
      await signUp(MEMBER)
      const cookie = (await page.context().cookies())
        .map(({ name, value }) => `${name}=${value}`)
        .join('; ')
      const unsubscribe = (headers: Readonly<Record<string, string>>) =>
        request.get(`${webhookUrl('unsubscribe')}?list=monthly`, { headers })

      // WHEN: the link is followed carrying her cookie, with neither an Origin
      // nor a Sec-Fetch-Site saying where the request came from
      const unmarked = await unsubscribe({ cookie })

      // THEN: it is refused before any run starts
      // 403 OK: a cross-site request refusal, the status every other route answers it with
      expect(unmarked.status()).toBe(403)
      expect(await countRunsByName(executeQuery, 'unsubscribe')).toBe(0)

      // AND (control): the same link followed from the app's own pages is served
      const sameOrigin = await unsubscribe({
        cookie,
        origin: PUBLIC_ORIGIN,
        'sec-fetch-site': 'same-origin',
      })
      expect(sameOrigin.status()).toBe(200)

      // AND (control): a mail server calling it with no cookie and no browser headers is served
      // (the request fixture shares the page's cookie jar, so the jar is emptied first)
      await page.context().clearCookies()
      const serverToServer = await unsubscribe({})
      expect(serverToServer.status()).toBe(200)

      // AND: exactly those two calls ran
      expect(await countRunsByName(executeQuery, 'unsubscribe')).toBe(2)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-017: a protected webhook judges the caller before the method: a caller who may not run it is answered as on the method it takes, whatever method she sends, and only a caller it admits learns which method it takes',
    { tag: ['@spec', '@domain:automations'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the deploy intake behind auth: session, a relay behind a bearer
      // token, and a member holding a key
      await startServerWithSchema({
        ...DEPLOY_INTAKE_APP,
        env: [{ key: 'RELAY_TOKEN', required: false, default: 'whk_live_relay_7c41d0' }],
        automations: [
          ...DEPLOY_INTAKE_APP.automations,
          {
            name: 'relay',
            trigger: {
              type: 'webhook',
              method: 'POST',
              auth: { type: 'bearer', token: '$env.RELAY_TOKEN' },
            },
            actions: [recordDeployment],
          },
        ],
      } as never)
      await signUp(MEMBER)
      const memberKey = await expectKeyMinted(page, 'Kofi laptop CLI')
      const caller = await cookieless(await originOf(page))

      // WHEN (control): an anonymous client posts to the intake, and to the relay with no token
      const anonymousPost = await caller.post(webhookUrl('deploy'), { data: { title: 'probe' } })
      const unsignedPost = await caller.post(webhookUrl('relay'), { data: { title: 'probe' } })
      // THEN (control): the intake does not acknowledge itself, and the relay asks for its token
      expect(anonymousPost.status()).toBe(404)
      expect(unsignedPost.status()).toBe(401)

      // WHEN: the same clients send a PUT and a DELETE instead
      const anonymousPut = await caller.put(webhookUrl('deploy'), { data: { title: 'probe' } })
      const anonymousDelete = await caller.delete(webhookUrl('deploy'))
      const unsignedPut = await caller.put(webhookUrl('relay'), { data: { title: 'probe' } })

      // THEN: each gets exactly the answer its POST got, never the method refusal
      expect(anonymousPut.status()).toBe(404)
      expect(anonymousDelete.status()).toBe(404)
      expect(await anonymousPut.text()).toBe(await anonymousPost.text())
      expect(unsignedPut.status()).toBe(401)
      expect(await unsignedPut.text()).toBe(await unsignedPost.text())
      expect(anonymousPut.headers()['allow']).toBeUndefined()
      expect(unsignedPut.headers()['allow']).toBeUndefined()

      // WHEN (control): the member sends a PUT with her key, and the relay's holder with its token
      const keyedPut = await caller.put(webhookUrl('deploy'), {
        headers: { 'x-api-key': memberKey },
        data: { title: 'probe' },
      })
      const signedPut = await caller.put(webhookUrl('relay'), {
        headers: { Authorization: 'Bearer whk_live_relay_7c41d0' },
        data: { title: 'probe' },
      })
      // THEN (control): only they are told the method is not the one the webhook takes
      expect(keyedPut.status()).toBe(405)
      expect(signedPut.status()).toBe(405)

      // AND: nothing ran
      expect(await countRunsByName(executeQuery, 'deploy')).toBe(0)
      expect(await countRunsByName(executeQuery, 'relay')).toBe(0)
      await caller.dispose()
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-REGRESSION: a deploy intake admits only identified callers, attributes their writes, and cannot be spoofed',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      page,
      request,
      startServerWithSchema,
      signUp,
      signOut,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      adminCreateUser,
      createApiKey,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: the deploy intake, an admin and a member each holding a key
      await startServerWithSchema(DEPLOY_INTAKE_APP)
      const admin = await createAuthenticatedAdmin(ADMIN)
      const adminKey = await expectKeyMinted(page, 'Ines release CLI')
      await signOut()
      const member = await signUp(MEMBER)
      const memberKey = await expectKeyMinted(page, 'Kofi laptop CLI')
      const caller = await cookieless(await originOf(page))

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-001: anonymous and forged-key calls get 404 and no run', async () => {
        expect(
          (await caller.post(webhookUrl('deploy'), { data: { title: 'anon' } })).status()
        ).toBe(404)
        const forged = await caller.post(webhookUrl('deploy'), {
          headers: { 'x-api-key': 'sk_not_a_real_key_0000000000000000' },
          data: { title: 'forged key' },
        })
        expect(forged.status()).toBe(404)
        expect(await countRunsByName(executeQuery, 'deploy')).toBe(0)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-002: a member key runs as the member', async () => {
        const response = await caller.post(webhookUrl('deploy'), {
          headers: { 'x-api-key': memberKey },
          data: { title: 'member deploy' },
        })
        expect(response.status()).toBe(200)
        const rows = await deploymentsTitled(executeQuery, 'member deploy')
        expect(rows).toHaveLength(1)
        expect(rows[0]!.caller_id).toBe(member.user.id)
        expect(rows[0]!.caller_role).toBe('member')
        expect(rows[0]!.created_by).toBe(member.user.id)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-003: a session cookie runs as the signed-in user', async () => {
        const response = await page.request.post(webhookUrl('deploy'), {
          data: { title: 'cookie deploy' },
        })
        expect(response.status()).toBe(200)
        const rows = await deploymentsTitled(executeQuery, 'cookie deploy')
        expect(rows).toHaveLength(1)
        expect(rows[0]!.caller_id).toBe(member.user.id)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-005: a forged body user changes nothing', async () => {
        const forgedUser = { id: admin.user.id, role: 'admin' }
        const promote = await caller.post(webhookUrl('promote'), {
          headers: { 'x-api-key': memberKey },
          data: { title: 'forged promote', user: forgedUser },
        })
        expect(promote.status()).toBe(404)
        const deploy = await caller.post(webhookUrl('deploy'), {
          headers: { 'x-api-key': memberKey },
          data: { title: 'forged deploy', user: forgedUser },
        })
        expect(deploy.status()).toBe(200)
        const rows = await deploymentsTitled(executeQuery, 'forged deploy')
        expect(rows[0]!.caller_id).toBe(member.user.id)
        expect(rows[0]!.created_by).toBe(member.user.id)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-004: requiredRole admin refuses the member and admits the admin', async () => {
        expect(await countRunsByName(executeQuery, 'promote')).toBe(0)
        const admitted = await caller.post(webhookUrl('promote'), {
          headers: { 'x-api-key': adminKey },
          data: { title: 'admin promote' },
        })
        expect(admitted.status()).toBe(200)
        expect(await countRunsByName(executeQuery, 'promote')).toBe(1)
        const rows = await deploymentsTitled(executeQuery, 'admin promote')
        expect(rows[0]!.caller_id).toBe(admin.user.id)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-006: a public webhook names a keyed caller, and nobody for an anonymous or cookie-only call', async () => {
        await caller.post(webhookUrl('public-ping'), {
          headers: { 'x-api-key': memberKey },
          data: { title: 'keyed ping' },
        })
        await caller.post(webhookUrl('public-ping'), { data: { title: 'anonymous ping' } })
        await page.request.post(webhookUrl('public-ping'), { data: { title: 'cookie ping' } })
        const keyed = await deploymentsTitled(executeQuery, 'keyed ping')
        expect(keyed[0]!.caller_id).toBe(member.user.id)
        const anonymous = await deploymentsTitled(executeQuery, 'anonymous ping')
        expect(anonymous[0]!.caller_id ?? '').toBe('')
        expect(anonymous[0]!.created_by).toBe('system')
        const cookieOnly = await deploymentsTitled(executeQuery, 'cookie ping')
        expect(cookieOnly).toHaveLength(1)
        expect(cookieOnly[0]!.caller_id ?? '').toBe('')
        expect(cookieOnly[0]!.created_by).toBe('system')
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-007: validate refuses a session webhook in an app without auth', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-webhook-session-'))
        const configPath = join(dir, 'app.yaml')
        try {
          await writeFile(
            configPath,
            [
              'name: deploy-intake',
              'automations:',
              '  - name: deploy',
              '    trigger: { type: webhook, method: POST, auth: { type: session } }',
              '    actions:',
              '      - name: noop',
              '        type: code',
              '        operator: runTypescript',
              '        props:',
              "          code: 'async function execute() { return {} }'",
              '',
            ].join('\n')
          )
          const result = await captureCliCommand('validate', [configPath])
          expect(result.exitCode).toBe(1)
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-012: validate refuses runAs system unless a session webhook requires a dedicated role', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-webhook-runas-'))
        const withRoles =
          'auth:\n  strategies:\n    - type: emailAndPassword\n  apiKeys: true\n  roles:\n    - name: node\n      level: 30\n'
        const configs = {
          noRole: '{ type: session, runAs: system }',
          signUpRole: '{ type: session, requiredRole: member, runAs: system }',
          bearer: '{ type: bearer, token: $env.REPORT_TOKEN, runAs: system }',
          valid: '{ type: session, requiredRole: node, runAs: system }',
        }
        try {
          const results = Object.fromEntries(
            await Promise.all(
              Object.entries(configs).map(async ([name, auth]) => {
                const path = join(dir, `${name}.yaml`)
                await writeFile(
                  path,
                  `name: fleet-control\n${withRoles}${sessionWebhookYaml(auth)}`
                )
                return [name, await captureCliCommand('validate', [path])] as const
              })
            )
          )
          for (const label of ['noRole', 'signUpRole', 'bearer']) {
            const result = results[label]!
            const output = `${result.stdout}\n${result.stderr}`
            expect(result.exitCode, `${label}: ${output}`).toBe(1)
            expect(output, label).toContain('runAs')
            expect(output, label).toContain('deploy')
          }
          expect(`${results.signUpRole!.stdout}\n${results.signUpRole!.stderr}`).toContain('member')
          expect(results.valid!.exitCode, results.valid!.stderr).toBe(0)
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      // ── Story 2: the intake addresses each caller by email and name
      {
        await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-008: the run reads the caller by email and name', async () => {
          await startServerWithSchema(DEPLOY_SIGNED_APP, { freshDatabase: true })
          const kofi = await signUp(MEMBER)
          const key = await expectKeyMinted(page, 'Kofi laptop CLI')
          const keyed = await cookieless(await originOf(page))
          const response = await keyed.post(webhookUrl('deploy'), {
            headers: { 'x-api-key': key },
            data: { title: 'crm 2026-10-14 08:40' },
          })
          expect(response.status()).toBe(200)
          const result = await executeQuery(
            'SELECT caller_id, caller_email, caller_name FROM signed_deployments WHERE title = $1',
            ['crm 2026-10-14 08:40']
          )
          expect(result.rows).toEqual([
            { caller_id: kofi.user.id, caller_email: MEMBER.email, caller_name: MEMBER.name },
          ])
        })
      }

      const call = async (automation: string, id: number) => {
        const response = await request.post(webhookUrl(automation), { data: { id } })
        return { status: response.status(), body: await response.text() }
      }

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-009: a session webhook runs as its caller, so a hidden ticket answers as a missing one and stays open', async () => {
        // One boot serves 009 to 014: the fleet's node reports ride along.
        await startServerWithSchema(
          {
            ...TICKET_DESK_APP,
            auth: NODE_REPORT_APP.auth,
            tables: [...TICKET_DESK_APP.tables, { ...NODE_REPORT_APP.tables[0], id: 2 }],
            automations: [...TICKET_DESK_APP.automations, ...NODE_REPORT_APP.automations],
          } as never,
          { freshDatabase: true }
        )
        const { user: nadia } = await createAuthenticatedMember({
          email: 'nadia@verdier.example',
          password: 'Pass123!',
        })
        await executeQuery(
          `INSERT INTO tickets (id, title, status, owner_id) VALUES
            (1, 'Printer jams on floor 2', 'open', $1),
            (2, 'Payroll export for the board', 'open', 'omar')`,
          [nadia.id]
        )
        const missing = await call('ticket-lookup', 999)
        const hidden = await call('ticket-lookup', 2)
        expect(hidden.status).toBe(missing.status)
        expect(hidden.body).not.toContain('Payroll')
        await call('ticket-close', 2)
        await call('ticket-close', 1)
        const statuses = await executeQuery('SELECT id, status FROM tickets ORDER BY id')
        expect(statuses.rows.map((row) => row['status'])).toEqual(['closed', 'open'])
      })

      const fleet =
        await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-010: runAs system runs a key caller as the system, and only an admin reads the run', async () => {
          await createAuthenticatedAdmin(ADMIN)
          const node = await adminCreateUser({ ...FLEET_NODE, role: NODE_ROLE })
          await signOut()
          await signIn({ email: FLEET_NODE.email, password: FLEET_NODE.password })
          const nodeKey = (await createApiKey({ name: 'fleet-node-01' })).key
          const machine = await cookieless(await originOf(page))
          const reported = await machine.post(webhookUrl('node-report'), {
            headers: { 'x-api-key': nodeKey },
            data: { hostname: 'par-node-01' },
          })
          expect(reported.status()).toBe(200)
          expect(await reportsFrom(executeQuery, 'par-node-01')).toEqual([
            { reported_by: node.user.id },
          ])
          await machine.post(webhookUrl('node-report-as-caller'), {
            headers: { 'x-api-key': nodeKey },
            data: { hostname: 'par-node-02' },
          })
          expect(await reportsFrom(executeQuery, 'par-node-02')).toEqual([])
          const records = await machine.get('/api/tables/node_reports/records', {
            headers: { 'x-api-key': nodeKey },
          })
          expect(records.status()).toBe(404)
          const run = await getLatestRunByName(executeQuery, 'node-report')
          const byKey = await machine.get(`/api/automations/runs/${run.id}`, {
            headers: { 'x-api-key': nodeKey },
          })
          expect(byKey.status()).toBe(404)
          expect((await request.get(`/api/automations/runs/${run.id}`)).status()).toBe(404)
          await signOut()
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          expect((await request.get(`/api/automations/runs/${run.id}`)).status()).toBe(200)
          await machine.dispose()
          return { nodeId: node.user.id, nodeKey }
        })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-011: runAs system still runs a cookie caller as the person', async () => {
        await signOut()
        await signIn({ email: FLEET_NODE.email, password: FLEET_NODE.password })
        await request.post(webhookUrl('node-report'), { data: { hostname: 'by-cookie' } })
        await request.post(webhookUrl('node-report'), {
          headers: { 'x-api-key': fleet.nodeKey },
          data: { hostname: 'by-cookie-and-key' },
        })
        expect(await reportsFrom(executeQuery, 'by-cookie')).toEqual([])
        expect(await reportsFrom(executeQuery, 'by-cookie-and-key')).toEqual([])
        const machine = await cookieless(await originOf(page))
        const keyAlone = await machine.post(webhookUrl('node-report'), {
          headers: { 'x-api-key': fleet.nodeKey },
          data: { hostname: 'by-key-alone' },
        })
        expect(keyAlone.status()).toBe(200)
        expect(await reportsFrom(executeQuery, 'by-key-alone')).toEqual([
          { reported_by: fleet.nodeId },
        ])
        await machine.dispose()
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-013: a cookie caller does not read her run of a runAs system webhook, and an admin does', async () => {
        await request.post(webhookUrl('node-report'), { data: { hostname: 'lyon-node-04' } })
        await request.post(webhookUrl('node-report-as-caller'), {
          data: { hostname: 'lyon-node-05' },
        })
        const run = await getLatestRunByName(executeQuery, 'node-report')
        const twinRun = await getLatestRunByName(executeQuery, 'node-report-as-caller')
        expect((await request.get(`/api/automations/runs/${run.id}`)).status()).toBe(404)
        expect((await request.get(`/api/automations/runs/${twinRun.id}`)).status()).toBe(200)
        const mine = await listedRunIds(request, 'node-report')
        expect(mine.all).not.toContain(run.id)
        expect(mine.byName).toEqual([])
        expect(mine.all).toContain(twinRun.id)
        await signOut()
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        expect((await request.get(`/api/automations/runs/${run.id}`)).status()).toBe(200)
        expect((await listedRunIds(request, 'node-report')).all).toContain(run.id)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-014: an immediate answer still runs a key caller as the system, and only an admin reads the run', async () => {
        const machine = await cookieless(await originOf(page))
        const queued = await machine.post(webhookUrl('node-report-queued'), {
          headers: { 'x-api-key': fleet.nodeKey },
          data: { hostname: 'par-node-07' },
        })
        expect(queued.status()).toBe(202)
        const { runId } = (await queued.json()) as { readonly runId: string }
        await expect
          .poll(async () => reportsFrom(executeQuery, 'par-node-07'))
          .toEqual([{ reported_by: fleet.nodeId }])
        const byKey = await machine.get(`/api/automations/runs/${runId}`, {
          headers: { 'x-api-key': fleet.nodeKey },
        })
        expect(byKey.status()).toBe(404)
        expect((await request.get(`/api/automations/runs/${runId}`)).status()).toBe(200)
        await machine.dispose()
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-015: on a public deployment, a signed-in visitor’s cookie-carrying GET to a webhook that another site sent is refused 403 and starts no run, while the same GET from the app’s own pages and a server-to-server call are served', async () => {
        // GIVEN: a public deployment whose newsletter unsubscribe link is a GET
        // webhook without auth, and a reader signed in to it
        await startServerWithSchema(
          {
            name: 'atelier-letters',
            auth: AUTH,
            tables: [
              {
                id: 1,
                name: 'unsubscriptions',
                fields: [{ id: 1, name: 'list', type: 'single-line-text' }],
              },
            ],
            automations: [
              {
                name: 'unsubscribe',
                trigger: { type: 'webhook', method: 'GET' },
                actions: [
                  {
                    name: 'record',
                    type: 'record',
                    operator: 'create',
                    props: {
                      table: 'unsubscriptions',
                      data: { list: '{{trigger.data.query.list}}' },
                    },
                  },
                ],
              },
            ],
          },
          { env: { BASE_URL: PUBLIC_ORIGIN }, freshDatabase: true }
        )
        await signUp(MEMBER)
        const cookie = (await page.context().cookies())
          .map(({ name, value }) => `${name}=${value}`)
          .join('; ')
        const unsubscribeLink = `${webhookUrl('unsubscribe')}?list=weekly`
        const unsubscribe = (headers: Readonly<Record<string, string>>) =>
          request.get(unsubscribeLink, { headers })

        // WHEN: a page on another site makes her browser follow the link — a
        // top-level navigation the browser marks cross-site, with her cookie
        const crossSite = await unsubscribe({ cookie, 'sec-fetch-site': 'cross-site' })
        // AND: another site fetches it with her cookie and its own Origin
        const foreignOrigin = await unsubscribe({ cookie, origin: 'https://evil.example.com' })

        // THEN: both are refused before any run starts
        // 403 OK: a cross-site request refusal, the status every other route answers it with
        expect(crossSite.status()).toBe(403)
        // 403 OK: a cross-site request refusal, the status every other route answers it with
        expect(foreignOrigin.status()).toBe(403)
        expect(await countRunsByName(executeQuery, 'unsubscribe')).toBe(0)

        // AND: the same link followed from the app's own pages is served
        const sameOrigin = await unsubscribe({
          cookie,
          origin: PUBLIC_ORIGIN,
          'sec-fetch-site': 'same-origin',
        })
        expect(sameOrigin.status()).toBe(200)

        // AND: a mail server calling it with no cookie and no browser headers is served
        // (the request fixture shares the page's cookie jar, so the jar is emptied first)
        await page.context().clearCookies()
        const serverToServer = await unsubscribe({})
        expect(serverToServer.status()).toBe(200)

        // AND: exactly those two calls ran
        expect(await countRunsByName(executeQuery, 'unsubscribe')).toBe(2)
        const recorded = await executeQuery('SELECT list FROM unsubscriptions')
        expect(recorded.rows).toEqual([{ list: 'weekly' }, { list: 'weekly' }])
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-016: a cookie-carrying GET to a webhook naming neither Origin nor Sec-Fetch-Site is refused 403, the same GET without the cookie is served', async () => {
        await signIn({ email: MEMBER.email, password: MEMBER.password })
        const cookie = (await page.context().cookies())
          .map(({ name, value }) => `${name}=${value}`)
          .join('; ')
        const unsubscribeLink = `${webhookUrl('unsubscribe')}?list=monthly`
        const unmarked = await request.get(unsubscribeLink, { headers: { cookie } })
        // 403 OK: a cross-site request refusal, the status every other route answers it with
        expect(unmarked.status()).toBe(403)
        expect(await countRunsByName(executeQuery, 'unsubscribe')).toBe(2)
        await page.context().clearCookies()
        const serverToServer = await request.get(unsubscribeLink)
        expect(serverToServer.status()).toBe(200)
        expect(await countRunsByName(executeQuery, 'unsubscribe')).toBe(3)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-017: a protected webhook judges the caller before the method; only a caller it admits gets 405', async () => {
        await startServerWithSchema(
          {
            ...DEPLOY_INTAKE_APP,
            env: [{ key: 'RELAY_TOKEN', required: false, default: 'whk_live_relay_7c41d0' }],
            automations: [
              ...DEPLOY_INTAKE_APP.automations,
              {
                name: 'relay',
                trigger: {
                  type: 'webhook',
                  method: 'POST',
                  auth: { type: 'bearer', token: '$env.RELAY_TOKEN' },
                },
                actions: [recordDeployment],
              },
            ],
          } as never,
          { freshDatabase: true }
        )
        await signUp(MEMBER)
        const memberKey = await expectKeyMinted(page, 'Kofi laptop CLI')
        const caller = await cookieless(await originOf(page))
        const anonymousPost = await caller.post(webhookUrl('deploy'), { data: { title: 'probe' } })
        const unsignedPost = await caller.post(webhookUrl('relay'), { data: { title: 'probe' } })
        expect(anonymousPost.status()).toBe(404)
        expect(unsignedPost.status()).toBe(401)
        const anonymousPut = await caller.put(webhookUrl('deploy'), { data: { title: 'probe' } })
        const anonymousDelete = await caller.delete(webhookUrl('deploy'))
        const unsignedPut = await caller.put(webhookUrl('relay'), { data: { title: 'probe' } })
        expect(anonymousPut.status()).toBe(404)
        expect(anonymousDelete.status()).toBe(404)
        expect(await anonymousPut.text()).toBe(await anonymousPost.text())
        expect(unsignedPut.status()).toBe(401)
        expect(await unsignedPut.text()).toBe(await unsignedPost.text())
        expect(anonymousPut.headers()['allow']).toBeUndefined()
        expect(unsignedPut.headers()['allow']).toBeUndefined()
        const keyedPut = await caller.put(webhookUrl('deploy'), {
          headers: { 'x-api-key': memberKey },
          data: { title: 'probe' },
        })
        const signedPut = await caller.put(webhookUrl('relay'), {
          headers: { Authorization: 'Bearer whk_live_relay_7c41d0' },
          data: { title: 'probe' },
        })
        expect(keyedPut.status()).toBe(405)
        expect(signedPut.status()).toBe(405)
        expect(await countRunsByName(executeQuery, 'deploy')).toBe(0)
        expect(await countRunsByName(executeQuery, 'relay')).toBe(0)
        await caller.dispose()
      })
    }
  )
})
