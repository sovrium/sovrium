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
import { eachDialect, test, expect } from '@/specs/fixtures'
import { INTERNAL_SCHEDULER_HEADERS } from '@/specs/fixtures/automation-alerts'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { defaultDialect } from '@/specs/fixtures/default-database'
import { lit, sqlFor } from '@/specs/helpers/account-erasure'
import { fileRecord, listed, observed, readJson } from './_organizations'
import type { AppEncoded } from '@/domain/models/app'
import type { ScenePerson, TenantScene } from '@/specs/fixtures/organizations'
import type { SceneOrganization } from '@/specs/fixtures/organizations-core'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, APIResponse, Page } from '@playwright/test'

/**
 * E2E Tests for Device Authorization (`auth.deviceAuthorization`)
 *
 * Source story: docs/user-stories/as-developer/authentication/device-authorization.md
 * Schemas: src/domain/models/app/auth/device-authorization.ts (`auth.deviceAuthorization`),
 *          src/domain/models/api/auth/auth.ts (`POST /api/auth/device/api-key`)
 *
 * The contract under test is the one the `sovrium login` command drives: the CLI requests a code
 * WITHOUT a session, a signed-in person claims and approves it, and the CLI redeems the approved
 * code for an API key — never for a session token, because Sovrium accepts only the session cookie
 * and `x-api-key`. Every CLI-side request therefore runs through a FRESH
 * `playwrightRequest.newContext()` with an empty cookie jar, and every 200 a key earns is paired
 * with the same request without it answering 401 (the isolation discipline of api-keys.spec.ts, for
 * the same reason).
 *
 * The polling interval is 5 seconds, enforced by the plugin from the second
 * poll on (`slow_down`). The criteria are written so no test waits it out:
 * each redeems an approved code on its FIRST poll, and -005 asserts the
 * throttle itself.
 */

const NOTES_TABLE = {
  id: 1,
  name: 'notes',
  fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
} as const

/** A step that does nothing: the criteria count runs, not what a run does. */
const NOOP = {
  name: 'noop',
  type: 'code',
  operator: 'runTypescript',
  props: { code: 'async function execute() { return { ok: true } }' },
} as const

/** Two automations a program starts by a call, so a sign-in may be limited to one of them. */
const DRAFT_AUTOMATIONS = [
  {
    name: 'push-draft',
    trigger: { type: 'webhook', method: 'POST', auth: { type: 'session' } },
    actions: [NOOP],
  },
  {
    name: 'publish-draft',
    trigger: { type: 'webhook', method: 'POST', auth: { type: 'session' } },
    actions: [NOOP],
  },
] as const

const DEVICE_APP = {
  name: 'device-auth-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    apiKeys: true,
    deviceAuthorization: true,
  },
  tables: [
    NOTES_TABLE,
    {
      id: 2,
      name: 'salaries',
      fields: [{ id: 1, name: 'person', type: 'single-line-text' }],
      permissions: { read: ['admin'] },
    },
  ],
  automations: DRAFT_AUTOMATIONS,
} as const

/** API keys on, the device flow withheld — the device surface must not exist. */
const API_KEYS_ONLY_APP = {
  name: 'device-auth-off-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    apiKeys: true,
  },
  tables: [NOTES_TABLE],
} as const

const APPROVER = {
  name: 'Noor Haddad',
  email: 'noor.haddad@example.com',
  password: 'LanternOrchard5!',
} as const

const BYSTANDER = {
  name: 'Tomasz Wierzbicki',
  email: 'tomasz.wierzbicki@example.com',
  password: 'CopperHarbor8!',
} as const

const CLI_CLIENT_ID = 'sovrium-cli'
const CODE_URL = '/api/auth/device/code'
const VERIFY_URL = '/api/auth/device'
const APPROVE_URL = '/api/auth/device/approve'
const DENY_URL = '/api/auth/device/deny'
const REDEEM_URL = '/api/auth/device/api-key'
const TOKEN_URL = '/api/auth/device/token'
const PROTECTED_URL = '/api/tables/notes/records'

interface DeviceCodeGrant {
  readonly device_code: string
  readonly user_code: string
  readonly verification_uri: string
  readonly expires_in: number
  readonly interval: number
}

interface RedeemedKey {
  readonly key: string
  readonly keyId: string
  readonly name: string
}

/** Origin of the server this test booted, for cookie-free request contexts. */
const originOf = async (page: Page): Promise<string> => {
  await page.goto('/')
  return new URL(page.url()).origin
}

/** The CLI: a request context with its own empty cookie jar — it never holds a session. */
const cliContext = (origin: string): Promise<APIRequestContext> =>
  playwrightRequest.newContext({ baseURL: origin })

/** Step 1 — the CLI asks for a code and the response must carry one. */
const expectCodeIssued = async (cli: APIRequestContext): Promise<DeviceCodeGrant> => {
  const response = await cli.post(CODE_URL, { data: { client_id: CLI_CLIENT_ID } })
  expect(response.status()).toBe(200)
  const grant = (await response.json()) as DeviceCodeGrant
  expect(grant.device_code.length).toBeGreaterThan(0)
  expect(grant.user_code.length).toBeGreaterThan(0)
  return grant
}

/** Steps 2 and 3 — the signed-in person claims the code by reading it, then approves it. */
const expectApproved = async (page: Page, userCode: string): Promise<void> => {
  const claim = await page.request.get(`${VERIFY_URL}?user_code=${encodeURIComponent(userCode)}`)
  expect(claim.status()).toBe(200)
  const approve = await page.request.post(APPROVE_URL, { data: { userCode } })
  expect(approve.status()).toBe(200)
}

/** Step 4 — the CLI redeems the device code. */
const redeem = (cli: APIRequestContext, deviceCode: string): Promise<APIResponse> =>
  cli.post(REDEEM_URL, { data: { device_code: deviceCode, client_id: CLI_CLIENT_ID } })

/** A refused redemption: 400 with the RFC 8628 error code, and no key in the body. */
const expectRedemptionRefused = async (response: APIResponse, error: string): Promise<void> => {
  expect(response.status()).toBe(400)
  const body = (await response.json()) as { readonly error?: string; readonly key?: string }
  expect(body.error).toBe(error)
  expect(body.key).toBeUndefined()
}

const apiKeyRowsOf = async (
  executeQuery: ExecuteQueryFn,
  userId: string
): Promise<ReadonlyArray<{ readonly id: string }>> => {
  const result = await executeQuery(
    `SELECT id FROM ${sqlFor(defaultDialect()).auth('api_key')} WHERE reference_id = ${lit(userId)}`
  )
  return result.rows as ReadonlyArray<{ readonly id: string }>
}

const DECIDE_URL = '/api/auth/device/decide'

/** The CLI's loopback listener, as it names itself in a code request. No listener runs: the cloud only stores it. */
const LOOPBACK_CALLBACK = 'http://127.0.0.1:53682/callback'
const DEVICE_RETURN_HEADER = 'sovrium-device-return'

/** Step 1, loopback — the CLI asks for a code and names where the browser returns. */
const expectLoopbackCodeIssued = async (
  cli: APIRequestContext,
  extra: { readonly device_name?: string } = {}
): Promise<DeviceCodeGrant> => {
  const response = await cli.post(CODE_URL, {
    data: { client_id: CLI_CLIENT_ID, redirect_uri: LOOPBACK_CALLBACK, ...extra },
  })
  expect(response.status()).toBe(200)
  expect(response.headers()[DEVICE_RETURN_HEADER]).toBe('loopback')
  return (await response.json()) as DeviceCodeGrant
}

/** The signed-in person claims a code by reading it, and gets the claimant's view of it. */
const claim = async (page: Page, userCode: string): Promise<Record<string, unknown>> => {
  const response = await page.request.get(`${VERIFY_URL}?user_code=${encodeURIComponent(userCode)}`)
  expect(response.status()).toBe(200)
  return (await response.json()) as Record<string, unknown>
}

/** The signed-in person decides a loopback request. */
const decide = (
  requester: APIRequestContext,
  userCode: string,
  decision: string
): Promise<APIResponse> => requester.post(DECIDE_URL, { data: { userCode, decision } })

/** The redirect the cloud sends the browser to, after a successful decision. */
const expectRedirect = async (response: APIResponse): Promise<URL> => {
  expect(response.status()).toBe(200)
  const { redirectTo } = (await response.json()) as { readonly redirectTo: string }
  return new URL(redirectTo)
}

/** Step 4, loopback — the CLI redeems with the code the browser carried back. */
const redeemWithCode = (
  cli: APIRequestContext,
  deviceCode: string,
  code: string
): Promise<APIResponse> =>
  cli.post(REDEEM_URL, { data: { device_code: deviceCode, client_id: CLI_CLIENT_ID, code } })

/**
 * Lets the next poll through without waiting the 5-second interval: the
 * throttle is -005's subject, not the subject of a test that polls twice.
 */
const forgetLastPoll = async (executeQuery: ExecuteQueryFn, userCode: string): Promise<void> => {
  await executeQuery(
    `UPDATE ${sqlFor(defaultDialect()).auth('device_code')} SET last_polled_at = NULL WHERE user_code = ${lit(userCode)}`
  )
}

const deviceRowOf = async (
  executeQuery: ExecuteQueryFn,
  userCode: string
): Promise<Record<string, unknown> | undefined> => {
  const dialect = defaultDialect()
  const soon =
    dialect === 'sqlite' ? String(Date.now() + 125_000) : "NOW() + INTERVAL '2 minutes 5 seconds'"
  const row = (
    await executeQuery(
      `SELECT status, redirect_uri, return_code_hash, expires_at <= ${soon} AS expires_within_two_minutes FROM ${sqlFor(dialect).auth('device_code')} WHERE user_code = ${lit(userCode)}`
    )
  ).rows[0]
  // SQLite answers a comparison with 0 or 1.
  return row && { ...row, expires_within_two_minutes: Boolean(row['expires_within_two_minutes']) }
}

// ── The limits a program asks for, and the organisation it signs in to ──────

/** Step 1 with limits — the program says what its key is for. */
const askLimited = (cli: APIRequestContext, keyScope: unknown): Promise<APIResponse> =>
  cli.post(CODE_URL, { data: { client_id: CLI_CLIENT_ID, key_scope: keyScope } })

const issuedGrant = async (response: APIResponse): Promise<DeviceCodeGrant> => {
  expect(response.status(), await response.text()).toBe(200)
  return (await response.json()) as DeviceCodeGrant
}

const withKey = (key: string) => ({ headers: { 'x-api-key': key } })

/** Agencies sharing one app, whose people sign their programs in. */
const AGENCIES_APP = {
  name: 'agencies-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    allowSignUp: true,
    apiKeys: true,
    deviceAuthorization: true,
    organizations: {},
  },
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      permissions: { read: 'authenticated', create: 'authenticated' },
    },
    {
      id: 2,
      name: 'contracts',
      fields: [{ id: 1, name: 'client', type: 'single-line-text' }],
      permissions: { read: ['organization:owner'], create: ['organization:owner'] },
    },
  ],
} as const satisfies AppEncoded

/** What the approval page reads about a request, for the person who opened it. */
interface ApprovalContext {
  readonly key_name?: string
  readonly scope?: unknown
  readonly organizations?: readonly {
    readonly id: string
    readonly name: string
    readonly role: string
  }[]
}

/** A program's request, opened by the person whose sign-in it is. */
const askedOf = async (
  scene: TenantScene,
  person: ScenePerson,
  extra: Readonly<Record<string, unknown>> = {}
): Promise<{ readonly grant: DeviceCodeGrant; readonly context: ApprovalContext }> => {
  const grant = await issuedGrant(
    await scene.visitor.post(CODE_URL, { data: { client_id: CLI_CLIENT_ID, ...extra } })
  )
  const context = await readJson<ApprovalContext>(
    person.request,
    `${VERIFY_URL}?user_code=${encodeURIComponent(grant.user_code)}`
  )
  return { grant, context }
}

const approveFor = (
  person: ScenePerson,
  { user_code }: DeviceCodeGrant,
  organization?: string
): Promise<APIResponse> =>
  person.request.post(APPROVE_URL, {
    data: { userCode: user_code, ...(organization === undefined ? {} : { organization }) },
  })

/** Whether a request still waits for its person, read without polling for it. */
const expectStillOpen = async (scene: TenantScene, { user_code }: DeviceCodeGrant) => {
  const [row] = await scene.rows('auth.device_code', { user_code })
  expect(row?.['status'], 'the request still waits').toBe('pending')
}

const keysHeldBy = async (scene: TenantScene, { userId }: ScenePerson): Promise<number> =>
  (await scene.rows('auth.api_key', { reference_id: userId })).length

/** Redeem an approved request, and give the key back with what came beside it. */
const redeemedKey = async (scene: TenantScene, { device_code }: DeviceCodeGrant) => {
  const response = await redeem(scene.visitor, device_code)
  const text = await response.text()
  expect(response.status(), text).toBe(200)
  return JSON.parse(text) as RedeemedKey & {
    readonly organization?: { readonly id: string; readonly name: string; readonly role: string }
  }
}

/** The titles of the notes a key lists. */
const notesListedBy = async (scene: TenantScene, key: string): Promise<readonly unknown[]> => {
  const response = await scene.visitor.get(PROTECTED_URL, withKey(key))
  const text = await response.text()
  expect(response.status(), text).toBe(200)
  return (
    JSON.parse(text) as { readonly records: readonly { readonly fields: { title: string } }[] }
  ).records.map(({ fields }) => fields.title)
}

/** One note in each organisation, filed by its own people. */
const fileNoteInEach = async (scene: TenantScene): Promise<void> => {
  const { ownerA, ownerB } = scene.people
  await fileRecord(ownerA.request, 'notes', { title: 'Brief of the first agency' })
  await fileRecord(ownerB.request, 'notes', { title: 'Brief of the second agency' })
}

const membershipIn = ({ id, name }: SceneOrganization, role: 'owner' | 'member') => ({
  id,
  name,
  role,
})

/** -020: what the program asked for is shown, then carried by its key. */
async function expectLimitsShownAndHeld(page: Page, executeQuery: ExecuteQueryFn): Promise<void> {
  await executeQuery(
    "INSERT INTO notes (id, title) VALUES (17, 'Launch page'), (18, 'Pricing page')"
  )
  const cli = await cliContext(await originOf(page))
  const limits = { records: { table: 'notes', ids: ['17'] }, automations: ['push-draft'] }
  const shown = { access: 'full', surfaces: ['api', 'mcp'], ...limits }
  const grant = await issuedGrant(await askLimited(cli, limits))

  // WHEN: the person opens the request
  const context = await claim(page, grant.user_code)

  // THEN: she sees both limits before approving
  expect(context['scope']).toEqual(shown)

  // WHEN: she approves, and the program redeems
  const approved = await page.request.post(APPROVE_URL, { data: { userCode: grant.user_code } })
  expect(approved.status()).toBe(200)
  const redeemed = await redeem(cli, grant.device_code)
  expect(redeemed.status(), await redeemed.text()).toBe(200)
  const issued = (await redeemed.json()) as RedeemedKey & { readonly scope?: unknown }

  // THEN: the key says its limits, and has them
  expect(issued.scope).toEqual(shown)
  const { key } = issued
  const start = async (name: string) =>
    (await cli.post(`/api/automations/${name}/webhook`, { ...withKey(key), data: {} })).status()
  expect((await cli.get(`${PROTECTED_URL}/17`, withKey(key))).status()).toBe(200)
  expect((await cli.get(`${PROTECTED_URL}/18`, withKey(key))).status()).toBe(404)
  expect(await start('push-draft')).toBeLessThan(300)
  expect(await start('publish-draft')).toBe(404)

  // AND (control): the note it does not name is there for the person herself
  expect((await page.request.get(`${PROTECTED_URL}/18`)).status()).toBe(200)
}

/** -021: limits the contract refuses issue no code. Counts every code: run it on an empty table. */
async function expectMalformedLimitsIssueNoCode(
  page: Page,
  executeQuery: ExecuteQueryFn
): Promise<void> {
  const cli = await cliContext(await originOf(page))
  const codes = async () =>
    (await executeQuery(`SELECT id FROM ${sqlFor(defaultDialect()).auth('device_code')}`)).rows
      .length as number
  await issuedGrant(await askLimited(cli, { access: 'read', surfaces: ['api'] }))
  expect(await codes()).toBe(1)

  // WHEN: it asks for each kind the contract refuses
  const malformed = {
    'an unknown access': { access: 'admin' },
    'an unknown surface': { surfaces: ['web'] },
    'automations on a read-only key': { access: 'read', automations: ['push-draft'] },
  }
  for (const [why, keyScope] of Object.entries(malformed)) {
    const refused = await askLimited(cli, keyScope)

    // THEN: it is refused in the vocabulary of the flow, and carries no code
    expect(refused.status(), why).toBe(400)
    const body = (await refused.json()) as Readonly<Record<string, unknown>>
    expect(body['error'], why).toBe('invalid_request')
    expect(body['device_code'], why).toBeUndefined()
  }

  // AND: no code was issued
  expect(await codes()).toBe(1)
}

/** -022: a person approves no record she cannot read. */
async function expectUnreadableLimitNotApproved(
  page: Page,
  executeQuery: ExecuteQueryFn,
  user: { readonly id: string }
): Promise<void> {
  await executeQuery("INSERT INTO salaries (id, person) VALUES (5, 'Agathe Morin')")
  const cli = await cliContext(await originOf(page))
  const grant = await issuedGrant(
    await askLimited(cli, { records: { table: 'salaries', ids: ['5'] } })
  )
  await claim(page, grant.user_code)

  // WHEN: she approves it
  const approval = await page.request.post(APPROVE_URL, { data: { userCode: grant.user_code } })

  // THEN: she gets 404, and the program still waits with no key
  expect(approval.status()).toBe(404)
  await expectRedemptionRefused(await redeem(cli, grant.device_code), 'authorization_pending')
  expect(await apiKeyRowsOf(executeQuery, user.id)).toHaveLength(0)

  // AND: she can still deny it
  const denied = await page.request.post(DENY_URL, { data: { userCode: grant.user_code } })
  expect(denied.status()).toBe(200)
  await forgetLastPoll(executeQuery, grant.user_code)
  await expectRedemptionRefused(await redeem(cli, grant.device_code), 'access_denied')
}

/** -028: an app serving nobody but itself has no organisation to name. */
async function expectNoOrganizationToName(
  page: Page,
  executeQuery: ExecuteQueryFn,
  user: { readonly id: string }
): Promise<void> {
  const cli = await cliContext(await originOf(page))
  const grant = await expectCodeIssued(cli)

  // WHEN: the person opens it
  const context = await claim(page, grant.user_code)

  // THEN: it names no organisation
  expect(context).not.toHaveProperty('organizations')

  // WHEN: her approval names one
  const naming = await page.request.post(APPROVE_URL, {
    data: { userCode: grant.user_code, organization: crypto.randomUUID() },
  })

  // THEN: she gets 400, and the program still waits
  expect(naming.status()).toBe(400)
  expect(await deviceRowOf(executeQuery, grant.user_code)).toMatchObject({ status: 'pending' })

  // WHEN: she approves it as before
  const approved = await page.request.post(APPROVE_URL, { data: { userCode: grant.user_code } })
  expect(approved.status()).toBe(200)
  const redeemed = await redeem(cli, grant.device_code)

  // THEN: the program receives its key, and nothing about an organisation or a limit
  expect(redeemed.status()).toBe(200)
  const issued = (await redeemed.json()) as RedeemedKey
  expect(Object.keys(issued).toSorted()).toEqual(['key', 'keyId', 'name'])
  expect((await apiKeyRowsOf(executeQuery, user.id)).map(({ id }) => id)).toEqual([issued.keyId])
  expect((await cli.get(PROTECTED_URL, withKey(issued.key))).status()).toBe(200)
}

/** -025: an organisation that is not hers answers as an unknown one, on both roads. */
async function expectForeignOrganizationNotApproved(scene: TenantScene): Promise<void> {
  const { memberA } = scene.people
  const { a, b } = scene.organizations
  const byCode = (await askedOf(scene, memberA)).grant
  const byClick = (await askedOf(scene, memberA, { redirect_uri: LOOPBACK_CALLBACK })).grant
  const roads = {
    'the plain approval': {
      grant: byCode,
      approve: (organization: string) => approveFor(memberA, byCode, organization),
    },
    'the one-click approval': {
      grant: byClick,
      approve: (organization: string) =>
        memberA.request.post(DECIDE_URL, {
          data: { userCode: byClick.user_code, decision: 'approve', organization },
        }),
    },
  }

  for (const [road, { grant, approve }] of Object.entries(roads)) {
    // WHEN: she names the other agency, then one that does not exist
    const foreign = await observed(await approve(b.id))
    const unknown = await observed(await approve(crypto.randomUUID()))

    // THEN: both answer 404 alike, and the request still waits
    expect(unknown.status, road).toBe(404)
    expect(foreign, road).toEqual(unknown)
    await expectStillOpen(scene, grant)

    // AND: her own is approved
    expect((await approve(a.id)).status(), road).toBe(200)
  }
}

/** -027: an approval is judged again when the program redeems. */
async function expectLeavingEndsTheApproval(scene: TenantScene): Promise<void> {
  const { both } = scene.people
  const { a, b } = scene.organizations
  const forFirst = (await askedOf(scene, both)).grant
  const forSecond = (await askedOf(scene, both)).grant
  expect((await approveFor(both, forFirst, a.id)).status()).toBe(200)
  expect((await approveFor(both, forSecond, b.id)).status()).toBe(200)

  // WHEN: she leaves the first before its program redeems
  const left = await both.request.post(`/api/organizations/${a.id}/leave`)
  expect(left.ok(), `leaving: ${left.status()} ${await left.text()}`).toBe(true)
  const redemption = await redeem(scene.visitor, forFirst.device_code)

  // THEN: that program is told access was denied, and no key exists
  await expectRedemptionRefused(redemption, 'access_denied')
  expect(await keysHeldBy(scene, both)).toBe(0)

  // AND: the other one receives its key
  expect((await redeemedKey(scene, forSecond)).organization).toMatchObject({ id: b.id })
}

/** -023: her one agency is taken without being named. */
async function expectSoleOrganizationTaken(scene: TenantScene): Promise<void> {
  const { memberA } = scene.people
  const hers = membershipIn(scene.organizations.a, 'member')
  const { grant, context } = await askedOf(scene, memberA)
  expect(context.organizations).toEqual([hers])

  // WHEN: she approves without naming it
  const approval = await approveFor(memberA, grant)
  expect(approval.status(), await approval.text()).toBe(200)

  // THEN: the program receives a key, and the organisation it works in
  const issued = await redeemedKey(scene, grant)
  expect(issued.organization).toEqual(hers)
  expect(await notesListedBy(scene, issued.key)).toEqual(['Brief of the first agency'])
}

/** -024: of two agencies, the key works in the one she names. */
async function expectChosenOrganizationHeld(scene: TenantScene): Promise<void> {
  const { both } = scene.people
  const { a, b } = scene.organizations
  const { grant, context } = await askedOf(scene, both)

  // THEN: she sees both, with her role in each
  expect(context.organizations).toEqual([membershipIn(a, 'member'), membershipIn(b, 'owner')])

  // WHEN: she approves naming none
  const unnamed = await approveFor(both, grant)

  // THEN: she gets 400, and the request still waits
  expect(unnamed.status()).toBe(400)
  await expectStillOpen(scene, grant)

  // WHEN: she names the second
  const approval = await approveFor(both, grant, b.id)
  expect(approval.status(), await approval.text()).toBe(200)

  // THEN: the key works there, and never in the first
  const issued = await redeemedKey(scene, grant)
  expect(issued.organization).toEqual(membershipIn(b, 'owner'))
  expect(await notesListedBy(scene, issued.key)).toEqual(['Brief of the second agency'])
}

/** -026: a member's key opens nothing of the owner's, who sees it and revokes it. */
async function expectMemberApprovesForHerself(scene: TenantScene): Promise<void> {
  const { ownerA, memberA } = scene.people
  await fileRecord(ownerA.request, 'contracts', { client: 'Harbour board' })
  expect(await listed(ownerA.request, 'contracts', 'client')).toEqual(['Harbour board'])

  // WHEN: a member signs her program in
  const { grant } = await askedOf(scene, memberA)
  const approval = await approveFor(memberA, grant)
  expect(approval.status(), await approval.text()).toBe(200)
  const { key, keyId } = await redeemedKey(scene, grant)

  // THEN: the key reads the notes, and not the contracts
  const contracts = await scene.visitor.get('/api/tables/contracts/records', withKey(key))
  expect(await notesListedBy(scene, key)).toEqual(['Brief of the first agency'])
  expect(contracts.status()).toBe(404)

  // AND: the owner sees it, with its holder
  const keysPath = `/api/organizations/${scene.organizations.a.id}/api-keys`
  const { apiKeys } = await readJson<{
    readonly apiKeys: readonly { readonly id: string; readonly holder: string }[]
  }>(ownerA.request, keysPath)
  expect(apiKeys).toMatchObject([{ id: keyId, holder: memberA.email }])

  // WHEN: the owner revokes it
  const revoked = await ownerA.request.delete(`${keysPath}/${keyId}`)
  expect(revoked.ok(), await revoked.text()).toBe(true)

  // THEN: it is refused
  expect((await scene.visitor.get(PROTECTED_URL, withKey(key))).status()).toBe(401)
}

/** -029: the name a program asks for is read before the approval, then kept by its key. */
async function expectAskedNameShownAndKept(scene: TenantScene): Promise<void> {
  const { ownerA, memberA } = scene.people
  const named = await askedOf(scene, memberA, { key_name: 'Nightly deploys' })
  const unnamed = await askedOf(scene, memberA)

  // THEN: she reads the name before deciding, and none where none was asked for
  expect(named.context.key_name, 'the name asked for').toBe('Nightly deploys')
  expect(unnamed.context).not.toHaveProperty('key_name')

  // WHEN: she approves, and the program redeems
  const approval = await approveFor(memberA, named.grant)
  expect(approval.status(), await approval.text()).toBe(200)
  const { keyId, name } = await redeemedKey(scene, named.grant)

  // THEN: the program is told the name, and the owner reads it beside its holder
  expect(name).toBe('Nightly deploys')
  const { apiKeys } = await readJson<{ readonly apiKeys: readonly unknown[] }>(
    ownerA.request,
    `/api/organizations/${scene.organizations.a.id}/api-keys`
  )
  expect(apiKeys).toMatchObject([{ id: keyId, name: 'Nightly deploys', holder: memberA.email }])
}

/** -030: the names a key takes, and those that issue no code. */
async function expectKeyNamesHeldToOneLine(
  page: Page,
  executeQuery: ExecuteQueryFn
): Promise<void> {
  const cli = await cliContext(await originOf(page))
  const ask = (key_name?: unknown) =>
    cli.post(CODE_URL, {
      data: { client_id: CLI_CLIENT_ID, ...(key_name === undefined ? {} : { key_name }) },
    })
  const nameOfKeyFor = async (response: APIResponse): Promise<string> => {
    const grant = await issuedGrant(response)
    await expectApproved(page, grant.user_code)
    const redeemed = await redeem(cli, grant.device_code)
    expect(redeemed.status(), await redeemed.text()).toBe(200)
    return ((await redeemed.json()) as RedeemedKey).name
  }
  const longest = 'Nightly deploys, north warehouse'
  expect(longest).toHaveLength(32)

  // WHEN: a program names its key with the 32 characters a name may have, and another names none
  // THEN: the first key carries that name, and the second the moment it was made
  expect(await nameOfKeyFor(await ask(longest))).toBe(longest)
  expect(await nameOfKeyFor(await ask())).toMatch(/^Sovrium CLI \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)

  // AND: the person finds the name in the list of her own keys
  const mine = await page.request.get('/api/auth/api-key/list')
  expect(await mine.text()).toContain(longest)

  // WHEN: a program asks for a name no key takes
  const codes = async () =>
    (await executeQuery(`SELECT id FROM ${sqlFor(defaultDialect()).auth('device_code')}`)).rows
      .length
  const before = await codes()
  const refusedNames = {
    'an empty name': '',
    'only spaces': '   ',
    'one character too many': `${longest}s`,
    'two lines': 'Nightly deploys\nApproved by the owner',
    'a name of null': null,
    'a number': 7,
  }
  for (const [why, keyName] of Object.entries(refusedNames)) {
    const refused = await ask(keyName)

    // THEN: it is told the request is invalid, and receives no code
    expect(refused.status(), why).toBe(400)
    const body = (await refused.json()) as Readonly<Record<string, unknown>>
    expect(body['error'], why).toBe('invalid_request')
    expect(body['device_code'], why).toBeUndefined()
  }
  expect(await codes()).toBe(before)
}

// ── A name the routes do not know ─────────────────────────────────────────

/** A refusal of the flow: 400 in its vocabulary, saying which name it could not read. */
const expectNameRefused = async (response: APIResponse, name: string, why: string) => {
  const text = await response.text()
  expect(response.status(), `${why}: ${text}`).toBe(400)
  const body = JSON.parse(text) as Readonly<Record<string, unknown>>
  expect(body['error'], why).toBe('invalid_request')
  expect(body['error_description'], why).toContain(name)
}

/** -031: a program is told of a limit the server cannot read, before anyone is asked to approve. */
async function expectUnknownNameIssuesNoCode(scene: TenantScene): Promise<void> {
  const { memberA } = scene.people
  const note = await fileRecord(memberA.request, 'notes', { title: 'Brief of the first agency' })
  const records = { table: 'notes', ids: [note.split('/').at(-1)] }
  const ask = (body: Readonly<Record<string, unknown>>) =>
    scene.visitor.post(CODE_URL, { data: { client_id: CLI_CLIENT_ID, ...body } })
  const codes = async () => (await scene.rows('auth.device_code', {})).length

  // WHEN: a program asks for limits with a name the server does not know
  const refused = {
    'a misspelt access': ['acces', { key_scope: { acces: 'read' } }],
    'a limit no key has': ['tables', { key_scope: { access: 'read', tables: ['notes'] } }],
    'an unknown name inside the records': [
      'view',
      { key_scope: { records: { ...records, view: 'open' } } },
    ],
    'a misspelt field': ['key_scopes', { key_scopes: { access: 'read' } }],
    'the same field in another spelling': ['keyScope', { keyScope: { access: 'read' } }],
    'an access outside the field': ['access', { access: 'read' }],
    'the scope of another protocol': ['scope', { scope: 'read' }],
  } as const
  for (const [why, [name, body]] of Object.entries(refused)) {
    // THEN: it is told which name, with 400
    await expectNameRefused(await ask(body), name, why)
  }

  // AND: no code was issued for any of them, by a form body either
  const form = await scene.visitor.post(CODE_URL, {
    form: { client_id: CLI_CLIENT_ID, key_scopes: '{"access":"read"}' },
  })
  await expectNameRefused(form, 'key_scopes', 'a misspelt field in a form body')
  expect(await codes()).toBe(0)

  // WHEN: a program names every field the route has, and another an empty limit
  const known = await ask({
    user_id: memberA.userId,
    redirect_uri: LOOPBACK_CALLBACK,
    device_name: 'north-warehouse',
    key_name: 'Nightly deploys',
    key_scope: { access: 'read', surfaces: ['api'], records },
  })
  const { context } = await askedOf(scene, memberA, { key_scope: {} })

  // THEN: the first has its code, and the second asks for everything she may do
  await issuedGrant(known)
  expect(context.scope).toEqual({ access: 'full', surfaces: ['api', 'mcp'] })
}

/** -032: an answer, or a redemption, the server cannot read whole decides and spends nothing. */
async function expectUnknownNameDecidesNothing(scene: TenantScene): Promise<void> {
  const { memberA } = scene.people
  const { id: organization } = scene.organizations.a
  const plain = (await askedOf(scene, memberA)).grant
  const loopback = (await askedOf(scene, memberA, { redirect_uri: LOOPBACK_CALLBACK })).grant
  const approve = (body: Readonly<Record<string, unknown>>) =>
    memberA.request.post(APPROVE_URL, { data: { userCode: plain.user_code, ...body } })
  const decideWith = (body: Readonly<Record<string, unknown>>) =>
    memberA.request.post(DECIDE_URL, {
      data: { userCode: loopback.user_code, decision: 'approve', ...body },
    })

  // WHEN: her approval, by either road, holds a name the server does not know
  const unknown = {
    organisation: scene.organizations.b.id,
    scope: { access: 'read' },
    key_scope: { access: 'read' },
  }
  for (const [name, value] of Object.entries(unknown)) {
    // THEN: she is told which name, with 400
    await expectNameRefused(await approve({ [name]: value }), name, `approve with ${name}`)
    await expectNameRefused(await decideWith({ [name]: value }), name, `decide with ${name}`)
  }

  // AND: both requests still wait for her
  await expectStillOpen(scene, plain)
  await expectStillOpen(scene, loopback)

  // WHEN: she approves with the names the routes have, and the program redeems with one they lack
  expect((await approve({ organization })).status()).toBe(200)
  await expectRedirect(await decideWith({ organization }))
  const redemption = await scene.visitor.post(REDEEM_URL, {
    data: {
      device_code: plain.device_code,
      client_id: CLI_CLIENT_ID,
      key_scope: { access: 'read' },
    },
  })

  // THEN: it is told which name, and no key was made
  await expectNameRefused(redemption, 'key_scope', 'redeem with key_scope')
  expect(await keysHeldBy(scene, memberA)).toBe(0)

  // AND: its code is not spent: the same redemption without that name gives the key
  const redeemed = await redeemedKey(scene, plain)
  expect(redeemed.organization?.id).toBe(organization)
}

test.describe('US-AUTH-DEVICE-AUTHORIZATION: the sovrium CLI signs in with a code approved in the browser and receives an API key', () => {
  // ==========================================================================
  // Opt-in — off by default, and refused without the API keys it mints.
  // ==========================================================================

  test(
    'API-AUTH-DEVICE-AUTHORIZATION-001: without the option every device endpoint answers 404 and API keys keep working unchanged',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: an app with API keys on and the device flow NOT declared, and a
      // signed-in user who mints a key the ordinary way
      await startServerWithSchema(API_KEYS_ONLY_APP)
      await signUp(APPROVER)
      const created = await page.request.post('/api/auth/api-key/create', {
        data: { name: 'Nightly export' },
      })
      expect(created.status()).toBe(200)
      const { key } = (await created.json()) as { readonly key: string }
      const cli = await cliContext(await originOf(page))

      // WHEN: a client calls each device endpoint
      const statuses = [
        (await cli.post(CODE_URL, { data: { client_id: CLI_CLIENT_ID } })).status(),
        (await page.request.get(`${VERIFY_URL}?user_code=WDJBMJHT`)).status(),
        (await page.request.post(APPROVE_URL, { data: { userCode: 'WDJBMJHT' } })).status(),
        (await page.request.post(DENY_URL, { data: { userCode: 'WDJBMJHT' } })).status(),
        (
          await cli.post(REDEEM_URL, {
            data: { device_code: 'unknown-device-code', client_id: CLI_CLIENT_ID },
          })
        ).status(),
      ]

      // THEN: the surface does not acknowledge its own existence
      expect(statuses).toEqual([404, 404, 404, 404, 404])

      // AND: x-api-key authentication is untouched — the key authenticates, and
      // the same context without it is anonymous (positive control)
      expect((await cli.get(PROTECTED_URL)).status()).toBe(401)
      expect((await cli.get(PROTECTED_URL, { headers: { 'x-api-key': key } })).status()).toBe(200)
    }
  )

  test(
    'API-AUTH-DEVICE-AUTHORIZATION-002: validate refuses deviceAuthorization without apiKeys and names apiKeys in the refusal',
    { tag: ['@spec', '@domain:auth'] },
    async () => {
      // GIVEN: a config that turns the device flow on and leaves API keys off
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-device-auth-'))
      const configPath = join(dir, 'app.yaml')
      await writeFile(
        configPath,
        [
          'name: device-auth-app',
          'auth:',
          '  strategies:',
          '    - type: emailAndPassword',
          '  deviceAuthorization: true',
          '',
        ].join('\n')
      )
      try {
        // WHEN: the operator validates it
        const result = await captureCliCommand('validate', [configPath])

        // THEN: it is refused, and the refusal says what to turn on
        expect(result.exitCode).toBe(1)
        const output = `${result.stdout}\n${result.stderr}`
        expect(output).toContain('deviceAuthorization')
        expect(output).toContain('apiKeys')

        // WHEN: the same config adds apiKeys: true
        await writeFile(
          configPath,
          [
            'name: device-auth-app',
            'auth:',
            '  strategies:',
            '    - type: emailAndPassword',
            '  apiKeys: true',
            '  deviceAuthorization: true',
            '',
          ].join('\n')
        )
        const fixed = await captureCliCommand('validate', [configPath])

        // THEN: it validates — the positive control proving the refusal above
        // was about apiKeys and nothing else in the file
        expect(fixed.exitCode).toBe(0)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  // ==========================================================================
  // Step 1 — requesting a code, for the one client the flow serves.
  // ==========================================================================

  test(
    'API-AUTH-DEVICE-AUTHORIZATION-003: the sovrium CLI gets a device code without a session, and any other client id is refused',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app with the device flow on, and a CLI holding no session
      await startServerWithSchema(DEVICE_APP)
      const cli = await cliContext(await originOf(page))

      // WHEN: the CLI requests a code as sovrium-cli
      const grant = await expectCodeIssued(cli)

      // THEN: it receives the RFC 8628 grant with the engine timings —
      // 30 minutes to approve, 5 seconds between polls
      expect(grant.expires_in).toBe(1800)
      expect(grant.interval).toBe(5)
      expect(grant.verification_uri.length).toBeGreaterThan(0)
      expect(grant.user_code).not.toBe(grant.device_code)

      // WHEN: another client asks for a code
      const foreign = await cli.post(CODE_URL, { data: { client_id: 'acme-deploy-tool' } })

      // THEN: it is refused and carries no code
      expect(foreign.status()).toBe(400)
      const body = (await foreign.json()) as { readonly device_code?: string }
      expect(body.device_code).toBeUndefined()
    }
  )

  // ==========================================================================
  // Steps 2–4 — the happy path ends with a working API key, once.
  // ==========================================================================

  test(
    'API-AUTH-DEVICE-AUTHORIZATION-004: an approved code is redeemed once for an API key of the approver that authenticates x-api-key requests',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: an app with the device flow on, a signed-in approver, and a CLI
      // that requested a code
      await startServerWithSchema(DEVICE_APP)
      const approver = await signUp(APPROVER)
      const cli = await cliContext(await originOf(page))
      const grant = await expectCodeIssued(cli)
      expect(await apiKeyRowsOf(executeQuery, approver.user.id)).toHaveLength(0)

      // WHEN: the approver claims and approves the code in the browser
      await expectApproved(page, grant.user_code)

      // AND: the CLI redeems the device code
      const redeemed = await redeem(cli, grant.device_code)

      // THEN: it receives a key, its id and a name, once
      expect(redeemed.status()).toBe(200)
      const issued = (await redeemed.json()) as RedeemedKey
      expect(issued.key.length).toBeGreaterThan(0)
      expect(issued.keyId.length).toBeGreaterThan(0)
      expect(issued.name.length).toBeGreaterThan(0)

      // AND: the response carries no session token under any name
      expect(Object.keys(issued).sort()).toEqual(['key', 'keyId', 'name'])

      // AND: the key belongs to the approver — one row, owned by them
      const rows = await apiKeyRowsOf(executeQuery, approver.user.id)
      expect(rows.map((row) => row.id)).toEqual([issued.keyId])

      // AND: the key authenticates an auth-gated route from the cookieless CLI,
      // which is anonymous without it (positive control)
      expect((await cli.get(PROTECTED_URL)).status()).toBe(401)
      expect(
        (await cli.get(PROTECTED_URL, { headers: { 'x-api-key': issued.key } })).status()
      ).toBe(200)

      // AND: the approver sees it among their own keys
      const listed = await page.request.get('/api/auth/api-key/list')
      expect(listed.status()).toBe(200)
      expect(await listed.text()).toContain(issued.keyId)

      // WHEN: the CLI (or anyone holding the device code) redeems it again
      const replay = await redeem(cli, grant.device_code)

      // THEN: the code is spent — invalid_grant, and no second key exists
      await expectRedemptionRefused(replay, 'invalid_grant')
      expect(await apiKeyRowsOf(executeQuery, approver.user.id)).toHaveLength(1)
    }
  )

  // ==========================================================================
  // The refusals a polling CLI reads.
  // ==========================================================================

  test(
    'API-AUTH-DEVICE-AUTHORIZATION-005: before approval a poll answers authorization_pending and an immediate second poll answers slow_down',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a code the CLI requested and nobody has approved yet
      await startServerWithSchema(DEVICE_APP)
      const cli = await cliContext(await originOf(page))
      const grant = await expectCodeIssued(cli)

      // WHEN: the CLI polls once
      const first = await redeem(cli, grant.device_code)

      // THEN: it is told to keep waiting
      await expectRedemptionRefused(first, 'authorization_pending')

      // WHEN: it polls again without waiting the 5-second interval
      const second = await redeem(cli, grant.device_code)

      // THEN: it is told to slow down
      await expectRedemptionRefused(second, 'slow_down')
    }
  )

  test(
    'API-AUTH-DEVICE-AUTHORIZATION-006: a denied code is redeemed for access_denied and mints no key',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a code the signed-in user has claimed
      await startServerWithSchema(DEVICE_APP)
      const user = await signUp(APPROVER)
      const cli = await cliContext(await originOf(page))
      const grant = await expectCodeIssued(cli)
      const claim = await page.request.get(
        `${VERIFY_URL}?user_code=${encodeURIComponent(grant.user_code)}`
      )
      expect(claim.status()).toBe(200)

      // WHEN: the user denies it, and the CLI polls
      const denied = await page.request.post(DENY_URL, { data: { userCode: grant.user_code } })
      expect(denied.status()).toBe(200)
      const response = await redeem(cli, grant.device_code)

      // THEN: the CLI is told access was denied, and no key was minted
      await expectRedemptionRefused(response, 'access_denied')
      expect(await apiKeyRowsOf(executeQuery, user.user.id)).toHaveLength(0)
    }
  )

  test(
    'API-AUTH-DEVICE-AUTHORIZATION-007: an approved code past its expiry is redeemed for expired_token and mints no key',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a code the user approved
      await startServerWithSchema(DEVICE_APP)
      const user = await signUp(APPROVER)
      const cli = await cliContext(await originOf(page))
      const grant = await expectCodeIssued(cli)
      await expectApproved(page, grant.user_code)

      // AND: its 30 minutes have run out (moved into the past in the database,
      // rather than waited for)
      const expired = await executeQuery(
        "UPDATE auth.device_code SET expires_at = NOW() - INTERVAL '1 minute' WHERE user_code = $1 RETURNING id",
        [grant.user_code]
      )
      expect(expired.rows).toHaveLength(1)

      // WHEN: the CLI redeems it
      const response = await redeem(cli, grant.device_code)

      // THEN: it is told to request a new code, and no key was minted
      await expectRedemptionRefused(response, 'expired_token')
      expect(await apiKeyRowsOf(executeQuery, user.user.id)).toHaveLength(0)
    }
  )

  test(
    'API-AUTH-DEVICE-AUTHORIZATION-008: the session-token endpoint refuses a sovrium-cli code without spending it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: an approved code
      await startServerWithSchema(DEVICE_APP)
      await signUp(APPROVER)
      const cli = await cliContext(await originOf(page))
      const grant = await expectCodeIssued(cli)
      await expectApproved(page, grant.user_code)

      // WHEN: a client tries the upstream token endpoint, which would answer a
      // raw session token
      const token = await cli.post(TOKEN_URL, {
        data: {
          grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
          device_code: grant.device_code,
          client_id: CLI_CLIENT_ID,
        },
      })

      // THEN: it is refused and carries no session token
      expect(token.status()).toBe(400)
      const body = (await token.json()) as { readonly access_token?: string }
      expect(body.access_token).toBeUndefined()

      // AND: the refusal did not consume the code — the API-key redemption
      // still succeeds on its first poll
      const redeemed = await redeem(cli, grant.device_code)
      expect(redeemed.status()).toBe(200)
      expect(((await redeemed.json()) as RedeemedKey).key.length).toBeGreaterThan(0)
    }
  )

  test(
    'API-AUTH-DEVICE-AUTHORIZATION-009: only the signed-in person who claimed a code can approve it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signIn, signOut }) => {
      // GIVEN: a code requested by the CLI
      await startServerWithSchema(DEVICE_APP)
      await signUp(BYSTANDER)
      await signOut()
      await signUp(APPROVER)
      await signOut()
      const origin = await originOf(page)
      const cli = await cliContext(origin)
      const grant = await expectCodeIssued(cli)

      // WHEN: an anonymous visitor tries to approve it
      const anonymous = await (
        await playwrightRequest.newContext({ baseURL: origin })
      ).post(APPROVE_URL, { data: { userCode: grant.user_code } })

      // THEN: it is refused
      expect(anonymous.ok()).toBe(false)

      // WHEN: the approver claims it, and a different signed-in user tries to approve it
      await signIn({ email: APPROVER.email, password: APPROVER.password })
      const claim = await page.request.get(
        `${VERIFY_URL}?user_code=${encodeURIComponent(grant.user_code)}`
      )
      expect(claim.status()).toBe(200)
      await signOut()
      await signIn({ email: BYSTANDER.email, password: BYSTANDER.password })
      const hijack = await page.request.post(APPROVE_URL, { data: { userCode: grant.user_code } })

      // THEN: it is refused too
      expect(hijack.ok()).toBe(false)

      // AND: the code is still pending — neither attempt approved it
      await expectRedemptionRefused(await redeem(cli, grant.device_code), 'authorization_pending')
    }
  )

  test(
    'API-AUTH-DEVICE-AUTHORIZATION-010: looking up user codes is limited to 5 per client per window and the sixth answers 429',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: a signed-in user and a real code to look up
      await startServerWithSchema(DEVICE_APP)
      await signUp(APPROVER)
      const cli = await cliContext(await originOf(page))
      const grant = await expectCodeIssued(cli)

      // WHEN: the same client looks the code up six times in a row
      const statuses: number[] = []
      for (let attempt = 0; attempt < 6; attempt++) {
        const response = await page.request.get(
          `${VERIFY_URL}?user_code=${encodeURIComponent(grant.user_code)}`
        )
        statuses.push(response.status())
      }

      // THEN: the first five are answered and the sixth is throttled — both
      // halves asserted, so a server that refuses everything fails too
      expect(statuses.slice(0, 5)).toEqual([200, 200, 200, 200, 200])
      expect(statuses[5]).toBe(429)
    }
  )

  // ==========================================================================
  // The loopback return — one click in the browser, back to the CLI.
  // ==========================================================================

  test(
    'API-AUTH-DEVICE-AUTHORIZATION-011: a code request names a return address only as an IP-literal loopback callback on an unprivileged port, and the cloud confirms it with the return header',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an app with the device flow on, and a CLI holding no session
      await startServerWithSchema(DEVICE_APP)
      const cli = await cliContext(await originOf(page))

      // WHEN: the CLI names its listener on 127.0.0.1, then on [::1]
      const ipv4 = await expectLoopbackCodeIssued(cli)
      const ipv6Response = await cli.post(CODE_URL, {
        data: { client_id: CLI_CLIENT_ID, redirect_uri: 'http://[::1]:61000/callback' },
      })

      // THEN: both are accepted, confirmed by the header, and stored as given
      expect(ipv6Response.status()).toBe(200)
      expect(ipv6Response.headers()[DEVICE_RETURN_HEADER]).toBe('loopback')
      const ipv6 = (await ipv6Response.json()) as DeviceCodeGrant
      expect((await deviceRowOf(executeQuery, ipv4.user_code))?.redirect_uri).toBe(
        LOOPBACK_CALLBACK
      )
      expect((await deviceRowOf(executeQuery, ipv6.user_code))?.redirect_uri).toBe(
        'http://[::1]:61000/callback'
      )

      // WHEN: the CLI asks without a return address (the code flow)
      const plain = await cli.post(CODE_URL, { data: { client_id: CLI_CLIENT_ID } })

      // THEN: it gets a code, and no header promising a return it did not ask for
      expect(plain.status()).toBe(200)
      expect(plain.headers()[DEVICE_RETURN_HEADER]).toBeUndefined()
      const plainGrant = (await plain.json()) as DeviceCodeGrant
      expect((await deviceRowOf(executeQuery, plainGrant.user_code))?.redirect_uri).toBeNull()

      // WHEN: a request names any other address — a host name, another scheme,
      // a privileged or out-of-range port, no port, another path, a query, a
      // LAN address — or a device name longer than 40 characters
      const refused = [
        { redirect_uri: 'http://localhost:53682/callback' },
        { redirect_uri: 'https://127.0.0.1:53682/callback' },
        { redirect_uri: 'http://127.0.0.1:80/callback' },
        { redirect_uri: 'http://127.0.0.1:65536/callback' },
        { redirect_uri: 'http://127.0.0.1/callback' },
        { redirect_uri: 'http://127.0.0.1:53682/oauth' },
        { redirect_uri: 'http://127.0.0.1:53682/callback?next=/admin' },
        { redirect_uri: 'http://192.168.1.10:53682/callback' },
        {
          redirect_uri: LOOPBACK_CALLBACK,
          device_name: 'Workstation in the north-east meeting room',
        },
      ]
      const codesBefore = (
        await executeQuery('SELECT COUNT(*)::int AS count FROM auth.device_code')
      ).rows[0]?.count
      const answers: Array<{
        status: number
        error?: string
        device_code?: string
        header?: string
      }> = []
      for (const fields of refused) {
        const response = await cli.post(CODE_URL, { data: { client_id: CLI_CLIENT_ID, ...fields } })
        const body = (await response.json()) as {
          readonly error?: string
          readonly device_code?: string
        }
        answers.push({
          status: response.status(),
          error: body.error,
          device_code: body.device_code,
          header: response.headers()[DEVICE_RETURN_HEADER],
        })
      }

      // THEN: every one is refused as an invalid request, with no code and no
      // header, and no row was written for any of them
      expect(answers).toEqual(
        refused.map(() => ({
          status: 400,
          error: 'invalid_request',
          device_code: undefined,
          header: undefined,
        }))
      )
      expect(
        (await executeQuery('SELECT COUNT(*)::int AS count FROM auth.device_code')).rows[0]?.count
      ).toBe(codesBefore)
    }
  )

  test(
    'API-AUTH-DEVICE-AUTHORIZATION-012: the person who claimed a code sees whether it returns to the CLI, when it was requested and from which machine, and nobody else does',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: a signed-in approver, a loopback request from a named machine,
      // and a code-flow request that names none
      await startServerWithSchema(DEVICE_APP)
      await signUp(APPROVER)
      const origin = await originOf(page)
      const cli = await cliContext(origin)
      const before = Date.now()
      const loopback = await expectLoopbackCodeIssued(cli, { device_name: "Noor's MacBook Pro" })
      const codeFlow = await expectCodeIssued(cli)

      // WHEN: somebody who is not signed in looks the loopback request up first
      const anonymous = await (
        await playwrightRequest.newContext({ baseURL: origin })
      ).get(`${VERIFY_URL}?user_code=${encodeURIComponent(loopback.user_code)}`)

      // THEN: they see its status, and nothing about where it came from
      expect(anonymous.status()).toBe(200)
      const stranger = (await anonymous.json()) as Record<string, unknown>
      expect(stranger.status).toBe('pending')
      expect(stranger.mode).toBeUndefined()
      expect(stranger.requested_at).toBeUndefined()
      expect(stranger.device_name).toBeUndefined()

      // WHEN: the approver claims the loopback request
      const seen = await claim(page, loopback.user_code)

      // THEN: the approval page can tell the person the request returns to the
      // CLI, when it was made, and from which machine
      expect(seen.mode).toBe('loopback')
      expect(seen.device_name).toBe("Noor's MacBook Pro")
      const requestedAt = Date.parse(String(seen.requested_at))
      expect(requestedAt).toBeGreaterThanOrEqual(before - 2000)
      expect(requestedAt).toBeLessThanOrEqual(Date.now() + 2000)

      // WHEN: the approver claims the code-flow request
      const plain = await claim(page, codeFlow.user_code)

      // THEN: it reads as a code to compare, with its time and no machine name
      expect(plain.mode).toBe('code')
      expect(Number.isNaN(Date.parse(String(plain.requested_at)))).toBe(false)
      expect(plain.device_name).toBeUndefined()
    }
  )

  test(
    'API-AUTH-DEVICE-AUTHORIZATION-013: approving a loopback request sends the browser back with a single-use code, valid two minutes at most, that redeems one API key',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a loopback request the signed-in approver has claimed
      await startServerWithSchema(DEVICE_APP)
      const approver = await signUp(APPROVER)
      const cli = await cliContext(await originOf(page))
      const grant = await expectLoopbackCodeIssued(cli)
      await claim(page, grant.user_code)

      // WHEN: the approver approves it in one click
      const redirect = await expectRedirect(await decide(page.request, grant.user_code, 'approve'))

      // THEN: the browser is sent back to the CLI's own listener, carrying a
      // 32-byte single-use code and nothing else
      expect(`${redirect.origin}${redirect.pathname}`).toBe(LOOPBACK_CALLBACK)
      expect([...redirect.searchParams.keys()]).toEqual(['code'])
      const code = redirect.searchParams.get('code') ?? ''
      expect(code).toMatch(/^[A-Za-z0-9_-]{43}$/)

      // AND: the request is approved, keeps only a hash of the code, and now
      // expires within two minutes rather than thirty
      const row = await deviceRowOf(executeQuery, grant.user_code)
      expect(row?.status).toBe('approved')
      expect(typeof row?.return_code_hash).toBe('string')
      expect(row?.return_code_hash).not.toContain(code)
      expect(row?.expires_within_two_minutes).toBe(true)

      // WHEN: the CLI redeems the device code with the code its listener received
      const redeemed = await redeemWithCode(cli, grant.device_code, code)

      // THEN: it receives the approver's key, which authenticates — and the
      // same cookieless request without it is anonymous
      expect(redeemed.status()).toBe(200)
      const issued = (await redeemed.json()) as RedeemedKey
      expect(Object.keys(issued).sort()).toEqual(['key', 'keyId', 'name'])
      expect((await apiKeyRowsOf(executeQuery, approver.user.id)).map((r) => r.id)).toEqual([
        issued.keyId,
      ])
      expect((await cli.get(PROTECTED_URL)).status()).toBe(401)
      expect(
        (await cli.get(PROTECTED_URL, { headers: { 'x-api-key': issued.key } })).status()
      ).toBe(200)

      // WHEN: the same code is presented again
      await forgetLastPoll(executeQuery, grant.user_code)
      const replay = await redeemWithCode(cli, grant.device_code, code)

      // THEN: it is spent, and no second key exists
      await expectRedemptionRefused(replay, 'invalid_grant')
      expect(await apiKeyRowsOf(executeQuery, approver.user.id)).toHaveLength(1)
    }
  )

  test(
    'API-AUTH-DEVICE-AUTHORIZATION-014: a loopback request approved in one click is not redeemed without its code or with a wrong one, and neither attempt spends it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a loopback request the approver has approved in one click, its
      // code on its way back to the CLI's listener
      await startServerWithSchema(DEVICE_APP)
      const approver = await signUp(APPROVER)
      const cli = await cliContext(await originOf(page))
      const grant = await expectLoopbackCodeIssued(cli)
      await claim(page, grant.user_code)
      const redirect = await expectRedirect(await decide(page.request, grant.user_code, 'approve'))
      const code = redirect.searchParams.get('code') ?? ''

      // WHEN: the CLI polls with the device code alone, as it does while it waits
      const withoutCode = await redeem(cli, grant.device_code)

      // THEN: it is told to keep waiting — the browser has not come back yet
      await expectRedemptionRefused(withoutCode, 'authorization_pending')

      // WHEN: somebody presents the device code with a code of their own making
      await forgetLastPoll(executeQuery, grant.user_code)
      const forged = await redeemWithCode(
        cli,
        grant.device_code,
        'k7Rv2NqXb9TzM4wLc8YpJ1sHd6fGa3eUo5iQ0yZnB2x'
      )

      // THEN: it is refused, and no key was minted
      await expectRedemptionRefused(forged, 'invalid_grant')
      expect(await apiKeyRowsOf(executeQuery, approver.user.id)).toHaveLength(0)

      // WHEN: the CLI then redeems with the code the browser carried back
      await forgetLastPoll(executeQuery, grant.user_code)
      const redeemed = await redeemWithCode(cli, grant.device_code, code)

      // THEN: neither refusal spent the request — the real code still redeems it
      expect(redeemed.status()).toBe(200)
      expect(((await redeemed.json()) as RedeemedKey).key.length).toBeGreaterThan(0)
      expect(await apiKeyRowsOf(executeQuery, approver.user.id)).toHaveLength(1)
    }
  )

  test(
    'API-AUTH-DEVICE-AUTHORIZATION-015: denying a loopback request sends the browser back with access_denied, and the CLI poll is refused without a key',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a loopback request the signed-in person has claimed but did not make
      await startServerWithSchema(DEVICE_APP)
      const person = await signUp(APPROVER)
      const cli = await cliContext(await originOf(page))
      const grant = await expectLoopbackCodeIssued(cli)
      await claim(page, grant.user_code)

      // WHEN: they deny it in one click
      const redirect = await expectRedirect(await decide(page.request, grant.user_code, 'deny'))

      // THEN: the browser is sent back to the CLI's listener with the denial, and no code
      expect(`${redirect.origin}${redirect.pathname}`).toBe(LOOPBACK_CALLBACK)
      expect(redirect.searchParams.get('error')).toBe('access_denied')
      expect(redirect.searchParams.has('code')).toBe(false)
      const row = await deviceRowOf(executeQuery, grant.user_code)
      expect(row?.status).toBe('denied')
      expect(row?.return_code_hash).toBeNull()

      // WHEN: the CLI polls
      const response = await redeem(cli, grant.device_code)

      // THEN: it is told access was denied, and no key exists
      await expectRedemptionRefused(response, 'access_denied')
      expect(await apiKeyRowsOf(executeQuery, person.user.id)).toHaveLength(0)
    }
  )

  test(
    'API-AUTH-DEVICE-AUTHORIZATION-016: a one-click decision is refused to an anonymous visitor, to anyone but the claimant, on a code-flow request, twice, and for any other decision',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signIn, signOut, executeQuery }) => {
      // GIVEN: two people with accounts, the approver signed in, a loopback
      // request and a code-flow request
      await startServerWithSchema(DEVICE_APP)
      await signUp(BYSTANDER)
      await signOut()
      await signUp(APPROVER)
      const origin = await originOf(page)
      const cli = await cliContext(origin)
      const loopback = await expectLoopbackCodeIssued(cli)
      const codeFlow = await expectCodeIssued(cli)
      const statusOf = async (userCode: string): Promise<unknown> =>
        (await deviceRowOf(executeQuery, userCode))?.status
      const expectNoRedirect = async (response: APIResponse): Promise<void> => {
        expect(response.ok()).toBe(false)
        const body = (await response.json().catch(() => ({}))) as { readonly redirectTo?: string }
        expect(body.redirectTo).toBeUndefined()
      }

      // WHEN: a visitor holding no session tries to approve the loopback request
      const anonymous = await playwrightRequest.newContext({ baseURL: origin })
      await expectNoRedirect(await decide(anonymous, loopback.user_code, 'approve'))

      // THEN: nothing changed
      expect(await statusOf(loopback.user_code)).toBe('pending')

      // WHEN: the approver claims it and sends a decision that is neither approve nor deny
      await claim(page, loopback.user_code)
      const vague = await decide(page.request, loopback.user_code, 'later')

      // THEN: it is refused as a bad request, and nothing changed
      expect(vague.status()).toBe(400)
      expect(await statusOf(loopback.user_code)).toBe('pending')

      // WHEN: the approver tries the one-click decision on a code-flow request
      await claim(page, codeFlow.user_code)
      const notLoopback = await decide(page.request, codeFlow.user_code, 'approve')

      // THEN: it is refused — that request has nowhere to return to — and the
      // CLI polling it is still told to wait
      expect(notLoopback.status()).toBe(400)
      await expectNoRedirect(notLoopback)
      expect(await statusOf(codeFlow.user_code)).toBe('pending')
      await expectRedemptionRefused(
        await redeem(cli, codeFlow.device_code),
        'authorization_pending'
      )

      // WHEN: another signed-in person tries to approve the request the approver claimed
      await signOut()
      await signIn({ email: BYSTANDER.email, password: BYSTANDER.password })
      await expectNoRedirect(await decide(page.request, loopback.user_code, 'approve'))

      // THEN: nothing changed
      expect(await statusOf(loopback.user_code)).toBe('pending')

      // WHEN: the claimant approves it (the positive control), then tries to
      // deny it after the fact
      await signOut()
      await signIn({ email: APPROVER.email, password: APPROVER.password })
      await expectRedirect(await decide(page.request, loopback.user_code, 'approve'))
      await expectNoRedirect(await decide(page.request, loopback.user_code, 'deny'))

      // THEN: the first decision stands
      expect(await statusOf(loopback.user_code)).toBe('approved')
    }
  )

  test(
    'API-AUTH-DEVICE-AUTHORIZATION-017: a loopback request approved on an older approval page is still redeemed by polling, without a code',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a loopback request, and an approval page that predates the
      // loopback return — it claims the code and calls the plain approve endpoint
      await startServerWithSchema(DEVICE_APP)
      const approver = await signUp(APPROVER)
      const cli = await cliContext(await originOf(page))
      const grant = await expectLoopbackCodeIssued(cli)
      await expectApproved(page, grant.user_code)

      // AND: no return code was ever issued for it
      const row = await deviceRowOf(executeQuery, grant.user_code)
      expect(row?.status).toBe('approved')
      expect(row?.return_code_hash).toBeNull()

      // WHEN: the CLI, still polling without a code, redeems it
      const redeemed = await redeem(cli, grant.device_code)

      // THEN: it receives the approver's key, once
      expect(redeemed.status()).toBe(200)
      const issued = (await redeemed.json()) as RedeemedKey
      expect((await apiKeyRowsOf(executeQuery, approver.user.id)).map((r) => r.id)).toEqual([
        issued.keyId,
      ])
      expect(
        (await cli.get(PROTECTED_URL, { headers: { 'x-api-key': issued.key } })).status()
      ).toBe(200)
      await forgetLastPoll(executeQuery, grant.user_code)
      await expectRedemptionRefused(await redeem(cli, grant.device_code), 'invalid_grant')
    }
  )

  // ==========================================================================
  // Bounding what an anonymous caller can make the server store.
  // ==========================================================================

  test(
    'API-AUTH-DEVICE-AUTHORIZATION-018: requesting device codes is limited to 20 per client per window, and the 21st answers 429',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the device flow on, and a CLI with no session
      await startServerWithSchema(DEVICE_APP, { rateLimitWindowSeconds: 60 })
      const cli = await cliContext(await originOf(page))

      // WHEN: the same client asks for a code twenty-one times in a row
      const statuses: number[] = []
      for (let attempt = 0; attempt < 21; attempt++) {
        const response = await cli.post(CODE_URL, { data: { client_id: CLI_CLIENT_ID } })
        statuses.push(response.status())
        if (attempt === 20) {
          // THEN: the 21st carries Retry-After and the shared rate-limit envelope
          const retryAfter = response.headers()['retry-after']
          expect(retryAfter).toBeDefined()
          expect(parseInt(retryAfter!)).toBeGreaterThan(0)
          expect(await response.json()).toMatchObject({ success: false, code: 'RATE_LIMITED' })
        }
      }

      // THEN: the first twenty are issued and the 21st is throttled — both
      // halves asserted, so a server that refuses everything fails too
      expect(statuses.slice(0, 20)).toEqual(Array.from({ length: 20 }, () => 200))
      expect(statuses[20]).toBe(429)
    }
  )

  test(
    'API-AUTH-DEVICE-AUTHORIZATION-019: the expired-row sweep deletes device codes and verification rows past their expiry, keeps live ones, and is reachable only with the scheduler token',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: two device codes, one aged past its expiry, and two verification
      // rows, one expired an hour ago and one valid for another hour
      await startServerWithSchema(DEVICE_APP)
      const cli = await cliContext(await originOf(page))
      const stale = await expectCodeIssued(cli)
      const live = await expectCodeIssued(cli)
      await executeQuery(
        "UPDATE auth.device_code SET expires_at = NOW() - INTERVAL '1 minute' WHERE user_code = $1",
        [stale.user_code]
      )
      await executeQuery(
        `INSERT INTO auth.verification (id, identifier, value, expires_at, created_at, updated_at)
         VALUES ($1, $2, $3, NOW() - INTERVAL '1 hour', NOW() - INTERVAL '2 hours', NOW() - INTERVAL '2 hours'),
                ($4, $5, $6, NOW() + INTERVAL '1 hour', NOW(), NOW())`,
        [
          'verification-expired-row',
          'expired-sign-in-link@example.com',
          'a1f0c3d9e8b7a6f5e4d3c2b1a0f9e8d7',
          'verification-live-row',
          'live-sign-in-link@example.com',
          'b2e1d4c0f9a8b7e6d5c4b3a2f1e0d9c8',
        ]
      )
      const remaining = async (): Promise<{ codes: string[]; verifications: string[] }> => {
        const codes = await executeQuery(
          'SELECT user_code FROM auth.device_code WHERE user_code IN ($1, $2)',
          [stale.user_code, live.user_code]
        )
        const verifications = await executeQuery(
          "SELECT id FROM auth.verification WHERE id IN ('verification-expired-row', 'verification-live-row')"
        )
        return {
          codes: codes.rows.map((row) => String(row['user_code'])).sort(),
          verifications: verifications.rows.map((row) => String(row['id'])).sort(),
        }
      }
      const everything = {
        codes: [stale.user_code, live.user_code].sort(),
        verifications: ['verification-expired-row', 'verification-live-row'],
      }

      // WHEN: the sweep is triggered without the scheduler token
      const anonymous = await request.post('/api/internal/auth/prune-expired')

      // THEN: the route does not exist for that caller, and nothing is deleted
      expect(anonymous.status()).toBe(404)
      expect(await remaining()).toEqual(everything)

      // WHEN: the scheduler triggers the sweep with its token
      const swept = await request.post('/api/internal/auth/prune-expired', {
        headers: INTERNAL_SCHEDULER_HEADERS,
      })

      // THEN: it answers how many rows of each kind it deleted
      expect(swept.status()).toBe(200)
      // toMatchObject: the sweep also counts the metadata-document clients it deletes (APP-AUTH-OAUTH-SERVER-048)
      expect(await swept.json()).toMatchObject({ deviceCodes: 1, verifications: 1 })

      // AND: only the expired rows are gone
      expect(await remaining()).toEqual({
        codes: [live.user_code],
        verifications: ['verification-live-row'],
      })
    }
  )

  // ==========================================================================
  // Limits: what the program asks for is what the person sees and what it gets.
  // ==========================================================================

  test(
    'API-AUTH-DEVICE-AUTHORIZATION-020: a sign-in limited to one record and one automation shows both before the approval, and its key carries them and nothing wider',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: two notes, and a program asking for the first one and one automation
      await startServerWithSchema(DEVICE_APP)
      await signUp(APPROVER)
      // WHEN: she opens, approves, and the program redeems (in the helper)
      // THEN: the key carries both limits and nothing wider
      await expectLimitsShownAndHeld(page, executeQuery)
    }
  )

  test(
    'API-AUTH-DEVICE-AUTHORIZATION-021: a request for limits naming an unknown access or surface, or automations beside a read-only access, is refused with 400 and issues no code',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a program that asked for well-formed limits and got a code
      await startServerWithSchema(DEVICE_APP)
      // WHEN: it asks for each kind the contract refuses (in the helper)
      // THEN: each is refused with 400 and issues no code
      await expectMalformedLimitsIssueNoCode(page, executeQuery)
    }
  )

  test(
    'API-AUTH-DEVICE-AUTHORIZATION-022: approving limits that name a record she cannot read answers 404, mints no key and leaves the request open to a denial',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a record only administrators read, and a program asking a member for it
      await startServerWithSchema(DEVICE_APP)
      const { user } = await signUp(APPROVER)
      // WHEN: she approves it, then denies it (in the helper)
      // THEN: 404 and no key, then the denial goes through
      await expectUnreadableLimitNotApproved(page, executeQuery, user)
    }
  )

  // ==========================================================================
  // The organisation: a key signed in from a program works in exactly one.
  // ==========================================================================

  test(
    'API-AUTH-DEVICE-AUTHORIZATION-023: a person of one organisation approves without naming it, and the program receives a key working in it with its id and name',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp }) => {
      // GIVEN: two agencies with a note each, and a program asking a member of the first
      const scene = await startTenantApp(AGENCIES_APP, {
        databaseEngine: 'sqlite',
        people: ['ownerA', 'memberA', 'ownerB'],
      })
      await fileNoteInEach(scene)
      // WHEN: she approves without naming it (in the helper)
      // THEN: the program receives a key working there, with its id and name
      await expectSoleOrganizationTaken(scene)
    }
  )

  test(
    'API-AUTH-DEVICE-AUTHORIZATION-024: a person of two organisations sees both, is refused with 400 when she names none, and the key works in the one she names only',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp }) => {
      // GIVEN: a program asking a person of both agencies, who works in the first
      const scene = await startTenantApp(AGENCIES_APP, {
        databaseEngine: 'sqlite',
        people: ['ownerA', 'ownerB', 'both'],
      })
      await fileNoteInEach(scene)
      // WHEN: she approves naming none, then the second (in the helper)
      // THEN: 400 and still open, then a key working in the second only
      await expectChosenOrganizationHeld(scene)
    }
  )

  test(
    'API-AUTH-DEVICE-AUTHORIZATION-025: naming an organisation she does not belong to answers 404 as an unknown one, by the plain approval and by the one-click one, and the request stays open',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp }) => {
      // GIVEN: a member of the first agency, with a request to approve by code and one by click
      const scene = await startTenantApp(AGENCIES_APP, {
        databaseEngine: 'sqlite',
        people: ['memberA'],
      })
      // WHEN: she names the other agency, then one that does not exist (in the helper)
      // THEN: both answer 404 alike, and the request still waits
      await expectForeignOrganizationNotApproved(scene)
    }
  )

  test(
    "API-AUTH-DEVICE-AUTHORIZATION-026: a member approves her own sign-in, its key opens nothing reserved to the owner, and the owner sees it among the organisation's keys and revokes it",
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp }) => {
      // GIVEN: an agency with a contract its owner alone reads
      const scene = await startTenantApp(AGENCIES_APP, {
        databaseEngine: 'sqlite',
        people: ['ownerA', 'memberA'],
      })
      const { ownerA } = scene.people
      await fileRecord(ownerA.request, 'notes', { title: 'Brief of the first agency' })
      // WHEN: a member signs her program in (in the helper)
      // THEN: its key reads the notes and not the contracts, and the owner lists and revokes it
      await expectMemberApprovesForHerself(scene)
    }
  )

  test(
    'API-AUTH-DEVICE-AUTHORIZATION-027: a person who leaves the organisation between the approval and the redemption gets no key, and the poll answers access_denied',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp }) => {
      // GIVEN: a person of both agencies who approved one program for each
      const scene = await startTenantApp(AGENCIES_APP, {
        databaseEngine: 'sqlite',
        people: ['both'],
      })
      // WHEN: she leaves the first before its program redeems (in the helper)
      // THEN: that program gets no key, and the other one does
      await expectLeavingEndsTheApproval(scene)
    }
  )

  test(
    'API-AUTH-DEVICE-AUTHORIZATION-028: without organisations the request names none, an organisation in the decision answers 400, and a request without limits is approved',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: an app serving nobody but itself, and a request without limits
      await startServerWithSchema(DEVICE_APP)
      const { user } = await signUp(APPROVER)
      // WHEN: her approval names one, then names none (in the helper)
      // THEN: 400 and the request still waits, then the key as before
      await expectNoOrganizationToName(page, executeQuery, user)
    }
  )

  test(
    'API-AUTH-DEVICE-AUTHORIZATION-030: without organisations too, a key takes the name its program asks for, one line of up to 32 characters, or the moment it was made when none is asked for, and any other name is refused with 400 and no code',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: an app serving nobody but itself, and a signed-in person
      await startServerWithSchema(DEVICE_APP)
      await signUp(APPROVER)
      // WHEN: programs ask for a name, for none, and for names no key takes (in the helper)
      // THEN: the name, the moment, and 400 with no code
      await expectKeyNamesHeldToOneLine(page, executeQuery)
    }
  )

  // ==========================================================================
  // @regression — one CLI sign-in, end to end, with its refusals.
  // ==========================================================================

  test(
    'API-AUTH-DEVICE-AUTHORIZATION-REGRESSION: a CLI signs in through the device flow and every refusal holds',
    { tag: ['@regression', '@domain:auth'] },
    async ({
      page,
      startServerWithSchema,
      startTenantApp,
      signUp,
      signIn,
      signOut,
      executeQuery,
    }) => {
      // GIVEN: an app with the device flow on, two users, and a CLI with no session
      await startServerWithSchema(DEVICE_APP)
      await signUp(BYSTANDER)
      await signOut()
      const approver = await signUp(APPROVER)
      const origin = await originOf(page)
      const cli = await cliContext(origin)

      await test.step('API-AUTH-DEVICE-AUTHORIZATION-002: validate refuses deviceAuthorization without apiKeys', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-device-auth-'))
        const configPath = join(dir, 'app.yaml')
        try {
          await writeFile(
            configPath,
            'name: device-auth-app\nauth:\n  strategies:\n    - type: emailAndPassword\n  deviceAuthorization: true\n'
          )
          const result = await captureCliCommand('validate', [configPath])
          expect(result.exitCode).toBe(1)
          expect(`${result.stdout}\n${result.stderr}`).toContain('apiKeys')
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('API-AUTH-DEVICE-AUTHORIZATION-003: the CLI gets a code and a foreign client does not', async () => {
        const grant = await expectCodeIssued(cli)
        expect(grant.expires_in).toBe(1800)
        expect(grant.interval).toBe(5)
        const foreign = await cli.post(CODE_URL, { data: { client_id: 'acme-deploy-tool' } })
        expect(foreign.status()).toBe(400)
      })

      await test.step('API-AUTH-DEVICE-AUTHORIZATION-005: an unapproved code is pending, then throttled', async () => {
        const grant = await expectCodeIssued(cli)
        await expectRedemptionRefused(await redeem(cli, grant.device_code), 'authorization_pending')
        await expectRedemptionRefused(await redeem(cli, grant.device_code), 'slow_down')
      })

      await test.step('API-AUTH-DEVICE-AUTHORIZATION-006: a denied code mints nothing', async () => {
        const grant = await expectCodeIssued(cli)
        const claim = await page.request.get(
          `${VERIFY_URL}?user_code=${encodeURIComponent(grant.user_code)}`
        )
        expect(claim.status()).toBe(200)
        const denied = await page.request.post(DENY_URL, { data: { userCode: grant.user_code } })
        expect(denied.status()).toBe(200)
        await expectRedemptionRefused(await redeem(cli, grant.device_code), 'access_denied')
        expect(await apiKeyRowsOf(executeQuery, approver.user.id)).toHaveLength(0)
      })

      await test.step('API-AUTH-DEVICE-AUTHORIZATION-007: an expired approved code mints nothing', async () => {
        const grant = await expectCodeIssued(cli)
        await expectApproved(page, grant.user_code)
        const expired = await executeQuery(
          "UPDATE auth.device_code SET expires_at = NOW() - INTERVAL '1 minute' WHERE user_code = $1 RETURNING id",
          [grant.user_code]
        )
        expect(expired.rows).toHaveLength(1)
        await expectRedemptionRefused(await redeem(cli, grant.device_code), 'expired_token')
        expect(await apiKeyRowsOf(executeQuery, approver.user.id)).toHaveLength(0)
      })

      const spared: { deviceCode?: string } = {}

      await test.step('API-AUTH-DEVICE-AUTHORIZATION-008: the session-token endpoint refuses without spending the code', async () => {
        const grant = await expectCodeIssued(cli)
        await expectApproved(page, grant.user_code)
        const token = await cli.post(TOKEN_URL, {
          data: {
            grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
            device_code: grant.device_code,
            client_id: CLI_CLIENT_ID,
          },
        })
        expect(token.status()).toBe(400)
        expect(
          ((await token.json()) as { readonly access_token?: string }).access_token
        ).toBeUndefined()
        spared.deviceCode = grant.device_code
      })

      await test.step('API-AUTH-DEVICE-AUTHORIZATION-004: the approved code is redeemed once for a working key', async () => {
        const deviceCode = spared.deviceCode ?? ''
        const redeemed = await redeem(cli, deviceCode)
        expect(redeemed.status()).toBe(200)
        const issued = (await redeemed.json()) as RedeemedKey
        expect((await cli.get(PROTECTED_URL)).status()).toBe(401)
        expect(
          (await cli.get(PROTECTED_URL, { headers: { 'x-api-key': issued.key } })).status()
        ).toBe(200)
        await expectRedemptionRefused(await redeem(cli, deviceCode), 'invalid_grant')
        expect(await apiKeyRowsOf(executeQuery, approver.user.id)).toHaveLength(1)
      })

      await test.step('API-AUTH-DEVICE-AUTHORIZATION-009: an anonymous visitor and a non-claimant cannot approve', async () => {
        const grant = await expectCodeIssued(cli)
        const anonymous = await (
          await playwrightRequest.newContext({ baseURL: origin })
        ).post(APPROVE_URL, { data: { userCode: grant.user_code } })
        expect(anonymous.ok()).toBe(false)
        const claim = await page.request.get(
          `${VERIFY_URL}?user_code=${encodeURIComponent(grant.user_code)}`
        )
        expect(claim.status()).toBe(200)
        await signOut()
        await signIn({ email: BYSTANDER.email, password: BYSTANDER.password })
        const hijack = await page.request.post(APPROVE_URL, { data: { userCode: grant.user_code } })
        expect(hijack.ok()).toBe(false)
        await expectRedemptionRefused(await redeem(cli, grant.device_code), 'authorization_pending')
      })

      await test.step('API-AUTH-DEVICE-AUTHORIZATION-010: the sixth user-code lookup in a window answers 429', async () => {
        const grant = await expectCodeIssued(cli)
        const statuses: number[] = []
        for (let attempt = 0; attempt < 6; attempt++) {
          const response = await page.request.get(
            `${VERIFY_URL}?user_code=${encodeURIComponent(grant.user_code)}`
          )
          statuses.push(response.status())
        }
        expect(statuses).toContain(429)
        expect(statuses[statuses.length - 1]).toBe(429)
      })

      await test.step('API-AUTH-DEVICE-AUTHORIZATION-001: without the option the device surface answers 404', async () => {
        await startServerWithSchema(API_KEYS_ONLY_APP)
        const offCli = await cliContext(await originOf(page))
        expect((await offCli.post(CODE_URL, { data: { client_id: CLI_CLIENT_ID } })).status()).toBe(
          404
        )
        expect(
          (
            await offCli.post(REDEEM_URL, {
              data: { device_code: 'unknown-device-code', client_id: CLI_CLIENT_ID },
            })
          ).status()
        ).toBe(404)
      })

      // ── The loopback return: one click, back to the CLI (fresh lookup window)
      {
        await startServerWithSchema(DEVICE_APP, { freshDatabase: true })
        const approver = await signUp(APPROVER)
        const cli = await cliContext(await originOf(page))

        await test.step('API-AUTH-DEVICE-AUTHORIZATION-011: only a loopback callback is a return address, confirmed by the header', async () => {
          await expectLoopbackCodeIssued(cli)
          const plain = await cli.post(CODE_URL, { data: { client_id: CLI_CLIENT_ID } })
          expect(plain.headers()[DEVICE_RETURN_HEADER]).toBeUndefined()
          const refused = await cli.post(CODE_URL, {
            data: { client_id: CLI_CLIENT_ID, redirect_uri: 'http://localhost:53682/callback' },
          })
          expect(refused.status()).toBe(400)
          expect(((await refused.json()) as { readonly error?: string }).error).toBe(
            'invalid_request'
          )
        })

        await test.step('API-AUTH-DEVICE-AUTHORIZATION-012: the claimant sees the mode, the time and the machine', async () => {
          const loopback = await expectLoopbackCodeIssued(cli, {
            device_name: "Noor's MacBook Pro",
          })
          const codeFlow = await expectCodeIssued(cli)
          const seen = await claim(page, loopback.user_code)
          expect(seen.mode).toBe('loopback')
          expect(seen.device_name).toBe("Noor's MacBook Pro")
          expect(Number.isNaN(Date.parse(String(seen.requested_at)))).toBe(false)
          expect((await claim(page, codeFlow.user_code)).mode).toBe('code')
        })

        await test.step('API-AUTH-DEVICE-AUTHORIZATION-013: one-click approval returns a single-use code that redeems one key', async () => {
          const grant = await expectLoopbackCodeIssued(cli)
          await claim(page, grant.user_code)
          const redirect = await expectRedirect(
            await decide(page.request, grant.user_code, 'approve')
          )
          expect(`${redirect.origin}${redirect.pathname}`).toBe(LOOPBACK_CALLBACK)
          const code = redirect.searchParams.get('code') ?? ''
          expect(code).toMatch(/^[A-Za-z0-9_-]{43}$/)
          expect(
            (await deviceRowOf(executeQuery, grant.user_code))?.expires_within_two_minutes
          ).toBe(true)
          const redeemed = await redeemWithCode(cli, grant.device_code, code)
          expect(redeemed.status()).toBe(200)
          const issued = (await redeemed.json()) as RedeemedKey
          expect(
            (await cli.get(PROTECTED_URL, { headers: { 'x-api-key': issued.key } })).status()
          ).toBe(200)
          await forgetLastPoll(executeQuery, grant.user_code)
          await expectRedemptionRefused(
            await redeemWithCode(cli, grant.device_code, code),
            'invalid_grant'
          )
          expect(await apiKeyRowsOf(executeQuery, approver.user.id)).toHaveLength(1)
        })
      }

      // ── Story 2: codes that do not redeem, a denial, an older page (fresh lookup window)
      {
        await startServerWithSchema(DEVICE_APP, { freshDatabase: true })
        const approver = await signUp(APPROVER)
        const cli = await cliContext(await originOf(page))

        await test.step('API-AUTH-DEVICE-AUTHORIZATION-014: no code or a wrong one does not redeem, nor spend the request', async () => {
          const grant = await expectLoopbackCodeIssued(cli)
          await claim(page, grant.user_code)
          const redirect = await expectRedirect(
            await decide(page.request, grant.user_code, 'approve')
          )
          await expectRedemptionRefused(
            await redeem(cli, grant.device_code),
            'authorization_pending'
          )
          await forgetLastPoll(executeQuery, grant.user_code)
          await expectRedemptionRefused(
            await redeemWithCode(
              cli,
              grant.device_code,
              'k7Rv2NqXb9TzM4wLc8YpJ1sHd6fGa3eUo5iQ0yZnB2x'
            ),
            'invalid_grant'
          )
          await forgetLastPoll(executeQuery, grant.user_code)
          const redeemed = await redeemWithCode(
            cli,
            grant.device_code,
            redirect.searchParams.get('code') ?? ''
          )
          expect(redeemed.status()).toBe(200)
        })

        await test.step('API-AUTH-DEVICE-AUTHORIZATION-015: a one-click denial returns access_denied and mints nothing', async () => {
          const keysBefore = (await apiKeyRowsOf(executeQuery, approver.user.id)).length
          const grant = await expectLoopbackCodeIssued(cli)
          await claim(page, grant.user_code)
          const redirect = await expectRedirect(await decide(page.request, grant.user_code, 'deny'))
          expect(redirect.searchParams.get('error')).toBe('access_denied')
          await expectRedemptionRefused(await redeem(cli, grant.device_code), 'access_denied')
          expect(await apiKeyRowsOf(executeQuery, approver.user.id)).toHaveLength(keysBefore)
        })

        await test.step('API-AUTH-DEVICE-AUTHORIZATION-017: a loopback request approved on an older page redeems by polling', async () => {
          const grant = await expectLoopbackCodeIssued(cli)
          await expectApproved(page, grant.user_code)
          const redeemed = await redeem(cli, grant.device_code)
          expect(redeemed.status()).toBe(200)
        })
      }

      // ── Story 3: who may decide, and what (fresh lookup window)
      {
        await startServerWithSchema(DEVICE_APP, { freshDatabase: true })
        await signUp(BYSTANDER)
        await signOut()
        await signUp(APPROVER)
        const origin = await originOf(page)
        const cli = await cliContext(origin)

        await test.step('API-AUTH-DEVICE-AUTHORIZATION-016: anonymous, non-claimant, code-flow, repeated and unknown decisions are refused', async () => {
          const loopback = await expectLoopbackCodeIssued(cli)
          const codeFlow = await expectCodeIssued(cli)
          const anonymous = await playwrightRequest.newContext({ baseURL: origin })
          expect((await decide(anonymous, loopback.user_code, 'approve')).ok()).toBe(false)
          await claim(page, loopback.user_code)
          expect((await decide(page.request, loopback.user_code, 'later')).status()).toBe(400)
          await claim(page, codeFlow.user_code)
          expect((await decide(page.request, codeFlow.user_code, 'approve')).status()).toBe(400)
          await signOut()
          await signIn({ email: BYSTANDER.email, password: BYSTANDER.password })
          expect((await decide(page.request, loopback.user_code, 'approve')).ok()).toBe(false)
          await signOut()
          await signIn({ email: APPROVER.email, password: APPROVER.password })
          await expectRedirect(await decide(page.request, loopback.user_code, 'approve'))
          expect((await decide(page.request, loopback.user_code, 'deny')).ok()).toBe(false)
          expect((await deviceRowOf(executeQuery, loopback.user_code))?.status).toBe('approved')
        })
      }

      // ── Story 4: what an anonymous caller can make the server store
      {
        await startServerWithSchema(DEVICE_APP, { freshDatabase: true, rateLimitWindowSeconds: 60 })
        const cli = await cliContext(await originOf(page))

        await test.step('API-AUTH-DEVICE-AUTHORIZATION-018: the 21st device-code request in a window answers 429', async () => {
          const statuses: number[] = []
          for (let attempt = 0; attempt < 21; attempt++) {
            const response = await cli.post(CODE_URL, { data: { client_id: CLI_CLIENT_ID } })
            statuses.push(response.status())
            if (attempt === 20) {
              const retryAfter = response.headers()['retry-after']
              expect(retryAfter).toBeDefined()
              expect(parseInt(retryAfter!)).toBeGreaterThan(0)
              expect(await response.json()).toMatchObject({ success: false, code: 'RATE_LIMITED' })
            }
          }
          expect(statuses.slice(0, 20)).toEqual(Array.from({ length: 20 }, () => 200))
          expect(statuses[20]).toBe(429)
        })
      }

      // ── Limits: what the program asks for is what the person sees (fresh lookup window)
      {
        await startServerWithSchema(DEVICE_APP, { freshDatabase: true })

        await test.step('API-AUTH-DEVICE-AUTHORIZATION-021: malformed limits are refused with 400 and issue no code', async () => {
          await expectMalformedLimitsIssueNoCode(page, executeQuery)
        })

        const { user } = await signUp(APPROVER)

        await test.step('API-AUTH-DEVICE-AUTHORIZATION-022: limits naming a record she cannot read are not approved', async () => {
          await expectUnreadableLimitNotApproved(page, executeQuery, user)
        })

        await test.step('API-AUTH-DEVICE-AUTHORIZATION-028: without organisations none is named, and a plain request is approved', async () => {
          await expectNoOrganizationToName(page, executeQuery, user)
        })

        await test.step('API-AUTH-DEVICE-AUTHORIZATION-020: the limits are shown before the approval, and its key carries them', async () => {
          await expectLimitsShownAndHeld(page, executeQuery)
        })

        await test.step('API-AUTH-DEVICE-AUTHORIZATION-030: a key takes the name asked for, or the moment it was made, and any other name issues no code', async () => {
          await expectKeyNamesHeldToOneLine(page, executeQuery)
        })

        // Last: it looks up no code, so it shares the window, and only what expired is counted
        const cli = await cliContext(await originOf(page))

        await test.step('API-AUTH-DEVICE-AUTHORIZATION-019: the token-gated sweep deletes only the expired rows', async () => {
          const stale = await expectCodeIssued(cli)
          const live = await expectCodeIssued(cli)
          await executeQuery(
            "UPDATE auth.device_code SET expires_at = NOW() - INTERVAL '1 minute' WHERE user_code = $1",
            [stale.user_code]
          )
          await executeQuery(
            `INSERT INTO auth.verification (id, identifier, value, expires_at, created_at, updated_at)
             VALUES ($1, $2, $3, NOW() - INTERVAL '1 hour', NOW() - INTERVAL '2 hours', NOW() - INTERVAL '2 hours'),
                    ($4, $5, $6, NOW() + INTERVAL '1 hour', NOW(), NOW())`,
            [
              'verification-expired-row',
              'expired-sign-in-link@example.com',
              'a1f0c3d9e8b7a6f5e4d3c2b1a0f9e8d7',
              'verification-live-row',
              'live-sign-in-link@example.com',
              'b2e1d4c0f9a8b7e6d5c4b3a2f1e0d9c8',
            ]
          )
          expect((await page.request.post('/api/internal/auth/prune-expired')).status()).toBe(404)
          const swept = await page.request.post('/api/internal/auth/prune-expired', {
            headers: INTERNAL_SCHEDULER_HEADERS,
          })
          expect(swept.status()).toBe(200)
          expect(await swept.json()).toMatchObject({ deviceCodes: 1, verifications: 1 })
          const codes = await executeQuery(
            'SELECT user_code FROM auth.device_code WHERE user_code IN ($1, $2)',
            [stale.user_code, live.user_code]
          )
          expect(codes.rows.map((row) => String(row['user_code']))).toEqual([live.user_code])
          const verifications = await executeQuery(
            "SELECT id FROM auth.verification WHERE id IN ('verification-expired-row', 'verification-live-row')"
          )
          expect(verifications.rows.map((row) => String(row['id']))).toEqual([
            'verification-live-row',
          ])
        })
      }

      // ── The organisation the key works in
      {
        const scene = await startTenantApp(AGENCIES_APP, {
          databaseEngine: 'sqlite',
          freshDatabase: true,
          people: ['ownerA', 'memberA', 'ownerB', 'both'],
        })
        await fileNoteInEach(scene)

        // First: the owner's list of keys then holds this one alone
        await test.step('API-AUTH-DEVICE-AUTHORIZATION-026: a member approves for herself, and the owner sees and revokes the key', async () => {
          await expectMemberApprovesForHerself(scene)
        })

        // Next: the key of -026 is revoked, so the owner's list holds this one alone
        await test.step('API-AUTH-DEVICE-AUTHORIZATION-029: the name a program asks for is read before the approval, then kept by its key', async () => {
          await expectAskedNameShownAndKept(scene)
        })

        await test.step('API-AUTH-DEVICE-AUTHORIZATION-023: her one organisation is taken without being named', async () => {
          await expectSoleOrganizationTaken(scene)
        })

        await test.step('API-AUTH-DEVICE-AUTHORIZATION-024: of two, the key works in the one she names only', async () => {
          await expectChosenOrganizationHeld(scene)
        })
      }
      {
        // Rebooted: five code lookups are allowed in a window, and -027 counts her keys from none
        const scene = await startTenantApp(AGENCIES_APP, {
          databaseEngine: 'sqlite',
          freshDatabase: true,
          people: ['memberA', 'both'],
        })

        await test.step('API-AUTH-DEVICE-AUTHORIZATION-025: an organisation that is not hers answers as an unknown one', async () => {
          await expectForeignOrganizationNotApproved(scene)
        })

        await test.step('API-AUTH-DEVICE-AUTHORIZATION-027: leaving before the redemption ends the approval', async () => {
          await expectLeavingEndsTheApproval(scene)
        })
      }
      {
        // Rebooted: five code lookups are allowed in a window
        const scene = await startTenantApp(AGENCIES_APP, {
          databaseEngine: 'sqlite',
          freshDatabase: true,
          people: ['ownerA', 'memberA'],
        })

        await test.step('API-AUTH-DEVICE-AUTHORIZATION-031: a request holding a name the route does not know issues no code', async () => {
          await expectUnknownNameIssuesNoCode(scene)
        })

        await test.step('API-AUTH-DEVICE-AUTHORIZATION-032: an approval, a decision or a redemption holding one decides and spends nothing', async () => {
          await expectUnknownNameDecidesNothing(scene)
        })
      }
    }
  )
})

eachDialect('US-AUTH-DEVICE-AUTHORIZATION: the name of a key made by a sign-in', (dialect) => {
  test(
    "API-AUTH-DEVICE-AUTHORIZATION-029: a program names the key it asks for: the person reads the name before approving, and the key carries it in the program's answer and in the owner's list of keys",
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp }) => {
      // GIVEN: an agency whose member runs two programs, one of them naming its key
      const scene = await startTenantApp(AGENCIES_APP, {
        databaseEngine: dialect,
        people: ['ownerA', 'memberA'],
      })
      // WHEN: she opens both requests and approves the named one (in the helper)
      // THEN: she reads the name first, and the key carries it for the program and the owner
      await expectAskedNameShownAndKept(scene)
    }
  )
})

eachDialect('US-AUTH-DEVICE-AUTHORIZATION: a name the routes do not know', (dialect) => {
  test(
    'API-AUTH-DEVICE-AUTHORIZATION-031: a request holding a name the route does not know, in the limits, in the records they name or beside them, is refused with 400 and issues no code, and empty limits ask for none',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp }) => {
      // GIVEN: a member of an agency, with a note she reads
      const scene = await startTenantApp(AGENCIES_APP, {
        databaseEngine: dialect,
        people: ['ownerA', 'memberA'],
      })
      // WHEN: programs ask for limits the server cannot read whole (in the helper)
      // THEN: 400 naming what it could not read and no code, while the fields the route has are taken
      await expectUnknownNameIssuesNoCode(scene)
    }
  )

  test(
    'API-AUTH-DEVICE-AUTHORIZATION-032: an approval, a decision or a redemption holding a name the route does not know is refused with 400, and the request waits for a right one',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp }) => {
      // GIVEN: two programs asking a member of an agency, one by code and one by click
      const scene = await startTenantApp(AGENCIES_APP, {
        databaseEngine: dialect,
        people: ['ownerA', 'memberA'],
      })
      // WHEN: she approves, then the program redeems, with a name the server does not know (in the helper)
      // THEN: 400 naming it each time, nothing decided and nothing spent
      await expectUnknownNameDecidesNothing(scene)
    }
  )
})
