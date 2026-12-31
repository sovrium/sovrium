/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { request as playwrightRequest } from '@playwright/test'
import { test, expect } from '@/specs/fixtures'
import { asApiKey, buildMcpRequestBody, buildMcpRequestHeaders } from '@/specs/fixtures/mcp'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Self-Service API Keys
 *
 * Source story: docs/user-stories/as-developer/authentication/api-keys.md
 * Schemas: src/domain/models/app/auth/api-keys.ts (`auth.apiKeys`)
 *
 * -010 to -015 hold that a key follows its owner's standing: `rejectBannedOwner` (DEC-089,
 * `better-auth/plugins/api-key.ts`) reads the ban LIVE in the key-validation path. Each of them
 * asserts the ban actually landed in the database as well as its effect, so a failure is the defect
 * and not a ban request that quietly did nothing.
 *
 * `APP-AI-MCP-AUTH-TOK-008` asserts the same property at the `/mcp` surface,
 * which inherits it by taking this same validation path (DEC-095).
 *
 * Isolation discipline — read before editing:
 * Every assertion that a KEY authenticates runs through a FRESH
 * `playwrightRequest.newContext()`, which has its own empty cookie jar. The
 * browser context's session cookie can never reach it, so a 200 there is
 * attributable to the key and nothing else. Each such assertion is paired with
 * a positive control (the same context WITHOUT the key must 401), so neither
 * half can pass vacuously.
 *
 * Do NOT "simplify" these to `page.request.get(url, { headers })`. Setting any
 * custom header on `page.request` silently drops the session cookie, which
 * makes the isolation incidental rather than stated — and would leave the spec
 * passing for a reason nobody wrote down.
 */

const NOTES_APP = {
  name: 'api-keys-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    apiKeys: true,
  },
  tables: [
    {
      name: 'notes',
      fields: [{ name: 'title', type: 'single-line-text' }],
    },
  ],
} as const

/** The same app with the opt-in withheld — the surface must not exist at all. */
const NOTES_APP_WITHOUT_API_KEYS = {
  name: 'api-keys-disabled-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'notes',
      fields: [{ name: 'title', type: 'single-line-text' }],
    },
  ],
} as const

const OWNER = {
  name: 'Dana Okonkwo',
  email: 'dana.okonkwo@example.com',
  password: 'CorrectHorseBattery1!',
} as const

const OTHER = {
  name: 'Marek Sobczyk',
  email: 'marek.sobczyk@example.com',
  password: 'TrombonePicnic7!',
} as const

const CREATE_URL = '/api/auth/api-key/create'
const LIST_URL = '/api/auth/api-key/list'
const GET_URL = '/api/auth/api-key/get'
const DELETE_URL = '/api/auth/api-key/delete'
const PROTECTED_URL = '/api/tables/notes/records'

/**
 * A statement key no legitimate role vocabulary would ever contain. Using a
 * marker rather than a real-looking grant keeps the escalation assertion
 * independent of whatever statement vocabulary the implementation picks for
 * `permissionsForRole` — a stored key carrying this string can only have come
 * from the request body.
 */
const ESCALATION_MARKER = 'sovrium-spec-escalation'

const BAN_URL = '/api/auth/admin/ban-user'
const UNBAN_URL = '/api/auth/admin/unban-user'

/**
 * The operator who does the banning. Provisioned via `adminBootstrap`, so an
 * admin exists before anybody signs up — the ban specs need a second account
 * with standing to call `/api/auth/admin/*`, and the victim must NOT be that
 * account (upstream refuses a self-ban with 400).
 */
const OPERATOR = {
  name: 'Priya Raghunathan',
  email: 'priya.raghunathan@example.com',
  password: 'GlacierPumpkin4!',
} as const

/**
 * `banned` reads back as a driver-native boolean on Postgres; a NULL column
 * means "never banned". Both are folded to a boolean so the assertion states
 * the standing rather than the storage.
 */
const bannedFlagOf = async (
  executeQuery: ExecuteQueryFn,
  userId: string
): Promise<boolean | null> => {
  const result = await executeQuery('SELECT banned FROM auth."user" WHERE id = $1', [userId])
  const rows = result.rows as ReadonlyArray<{ readonly banned: boolean | null }>
  expect(rows).toHaveLength(1)
  return rows[0]!.banned
}

/** Origin of the server this test booted, for cookie-free request contexts. */
const originOf = async (page: Page): Promise<string> => {
  await page.goto('/')
  return new URL(page.url()).origin
}

/** A request context with its own empty cookie jar — no session can leak in. */
const cookielessContext = (origin: string): Promise<APIRequestContext> =>
  playwrightRequest.newContext({ baseURL: origin })

/** Mint a key through the CLIENT path: the browser context's session cookie. */
const createKey = async (
  page: Page,
  body: Readonly<Record<string, unknown>>
): Promise<{ readonly id: string; readonly key: string }> => {
  const response = await page.request.post(CREATE_URL, { data: body })
  expect(response.status()).toBe(200)
  const created = (await response.json()) as { readonly id: string; readonly key: string }
  return created
}

const rowsForOwner = async (
  executeQuery: ExecuteQueryFn,
  referenceId: string
): Promise<ReadonlyArray<{ readonly id: string; readonly permissions: string | null }>> => {
  const result = await executeQuery(
    'SELECT id, permissions FROM auth.api_key WHERE reference_id = $1',
    [referenceId]
  )
  return result.rows as ReadonlyArray<{ readonly id: string; readonly permissions: string | null }>
}

/**
 * The notes app with every account-security door a key could reach mounted:
 * two-step verification, device sign-in and the emailed one-time code. With
 * them present, a 404 to a keyed request is the key boundary answering, not a
 * route the app never had.
 */
const ACCOUNT_SURFACE_APP = {
  name: 'api-keys-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    apiKeys: true,
    twoFactor: true,
    deviceAuthorization: true,
    emailTemplates: {
      emailOtp: { subject: 'Your api-keys-app code', text: 'Your code is $otp' },
    },
  },
  tables: NOTES_APP.tables,
} as const

const UPDATE_KEY_URL = '/api/auth/api-key/update'

/** The id of every key the owner holds, as stored. */
const keyIdsOf = async (
  executeQuery: ExecuteQueryFn,
  referenceId: string
): Promise<ReadonlyArray<string>> =>
  (await rowsForOwner(executeQuery, referenceId)).map((row) => row.id).toSorted()

/** A key that stopped working, as its owner's list with `includeRevoked` shows it (D16). */
interface RevokedKeyTrace {
  readonly id: string
  readonly name: string | null
  readonly reason: string
  readonly revokedAt: string
  readonly refusedCount: number
  readonly lastRefusedAt: string | null
}

/** The signed-in user's key list, her dead keys' traces included. */
const listWithRevoked = async (
  page: Page
): Promise<{
  readonly apiKeys: ReadonlyArray<{ readonly id: string }>
  readonly revokedApiKeys: ReadonlyArray<RevokedKeyTrace>
}> => {
  const response = await page.request.get(`${LIST_URL}?includeRevoked=true`)
  expect(response.status()).toBe(200)
  const body = (await response.json()) as {
    readonly apiKeys: ReadonlyArray<{ readonly id: string }>
    readonly revokedApiKeys?: ReadonlyArray<RevokedKeyTrace>
  }
  expect(body.revokedApiKeys, 'includeRevoked answers a revokedApiKeys list').toBeDefined()
  return { apiKeys: body.apiKeys, revokedApiKeys: body.revokedApiKeys ?? [] }
}

/** Every dead-key trace the store holds, whoever owns it. */
const tombstoneCount = async (executeQuery: ExecuteQueryFn): Promise<number> =>
  Number(
    (
      (await executeQuery('SELECT COUNT(*) AS total FROM auth.api_key_tombstone')).rows[0] as {
        readonly total: number | string
      }
    ).total
  )

/** How many dead-key traces one account holds. */
const tombstonesOf = async (executeQuery: ExecuteQueryFn, userId: string): Promise<number> =>
  (await executeQuery('SELECT id FROM auth.api_key_tombstone WHERE reference_id = $1', [userId]))
    .rows.length

test.describe('US-AUTH-API-KEYS: a signed-in user mints, uses and revokes their own API keys', () => {
  // ==========================================================================
  // Secret handling — the key is shown once and stored only as a hash.
  // ==========================================================================

  test(
    'API-AUTH-API-KEYS-001: creating a key returns the plaintext value exactly once — list and get never return it again',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: an app with self-service API keys enabled, and a signed-in user
      await startServerWithSchema(NOTES_APP)
      await signUp(OWNER)

      // WHEN: the user mints a key named for the job that will carry it
      const created = await createKey(page, { name: 'CI deploy pipeline' })

      // THEN: the create response carries the plaintext value
      expect(created.key.length).toBeGreaterThan(0)
      expect(created.id.length).toBeGreaterThan(0)

      // WHEN: the same user lists their keys
      const listResponse = await page.request.get(LIST_URL)
      expect(listResponse.status()).toBe(200)
      const listBody = await listResponse.text()

      // THEN: the key is listed — positive control, so the absence asserted
      // next is an absence within a response that genuinely describes this key
      expect(listBody).toContain(created.id)
      expect(listBody).toContain('CI deploy pipeline')

      // AND: the plaintext value appears nowhere in it, under any field name
      expect(listBody).not.toContain(created.key)

      // WHEN: the user reads that one key back by id
      const getResponse = await page.request.get(`${GET_URL}?id=${created.id}`)
      expect(getResponse.status()).toBe(200)
      const getBody = await getResponse.text()

      // THEN: same again — the key is described, but never re-issued
      expect(getBody).toContain(created.id)
      expect(getBody).not.toContain(created.key)
    }
  )

  test(
    'API-AUTH-API-KEYS-002: the stored key column is a hash of the issued key, never the issued value',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: an app with self-service API keys enabled, and a signed-in user
      await startServerWithSchema(NOTES_APP)
      const owner = await signUp(OWNER)

      // WHEN: the user mints a key
      const created = await createKey(page, { name: 'Nightly backup job' })

      // THEN: the row exists — positive control for the inequality below, which
      // would otherwise pass vacuously against an empty result set
      const result = await executeQuery(
        'SELECT key, reference_id FROM auth.api_key WHERE id = $1',
        [created.id]
      )
      const rows = result.rows as ReadonlyArray<{
        readonly key: string
        readonly reference_id: string
      }>
      expect(rows).toHaveLength(1)

      // AND: the row belongs to the user who created it
      expect(rows[0]!.reference_id).toBe(owner.user.id)

      // AND: the stored value is NOT the issued credential. This is the
      // security contract — a database reader must not be able to authenticate.
      expect(rows[0]!.key).not.toBe(created.key)

      // AND: it is specifically the unpadded base64url SHA-256 digest. This
      // second assertion pins the DEFAULT hasher: it fails if someone sets
      // `disableKeyHashing` or swaps in a custom hasher, either of which is a
      // deliberate decision that should not pass silently.
      const digest = createHash('sha256').update(created.key).digest('base64url')
      expect(rows[0]!.key).toBe(digest)
    }
  )

  // ==========================================================================
  // Lifecycle — a key authenticates, and stops authenticating once revoked.
  // ==========================================================================

  test(
    'API-AUTH-API-KEYS-003: a valid key authenticates an /api/* request from a context carrying no session cookie',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: an app with self-service API keys enabled, and a minted key
      await startServerWithSchema(NOTES_APP)
      await signUp(OWNER)
      const created = await createKey(page, { name: 'Reporting script' })
      const origin = await originOf(page)
      const bare = await cookielessContext(origin)

      // WHEN: that cookie-free context calls a protected endpoint with no credential
      // THEN: it is rejected — the positive control proving the context really is
      // anonymous, so the 200 below cannot be coming from a leaked session
      expect((await bare.get(PROTECTED_URL)).status()).toBe(401)

      // WHEN: the same context presents the key in the x-api-key header
      const authenticated = await bare.get(PROTECTED_URL, {
        headers: { 'x-api-key': created.key },
      })

      // THEN: the request is authenticated as the key's owner
      expect(authenticated.status()).toBe(200)
    }
  )

  test(
    'API-AUTH-API-KEYS-004: revoking a key rejects the identical request that succeeded a moment earlier',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: an app with a minted key that currently authenticates
      await startServerWithSchema(NOTES_APP)
      await signUp(OWNER)
      const created = await createKey(page, { name: 'Temporary migration key' })
      const origin = await originOf(page)
      const bare = await cookielessContext(origin)

      const beforeRevoke = await bare.get(PROTECTED_URL, {
        headers: { 'x-api-key': created.key },
      })
      // Positive control: the key works BEFORE revocation, so the 401 after it
      // is caused by the revocation and not by a bad key or a bad endpoint.
      expect(beforeRevoke.status()).toBe(200)

      // WHEN: the owner revokes it
      const revoked = await page.request.post(DELETE_URL, { data: { keyId: created.id } })
      expect(revoked.status()).toBe(200)

      // THEN: the row is gone — the revocation is a deletion, not a flag
      const result = await executeQuery('SELECT id FROM auth.api_key WHERE id = $1', [created.id])
      expect(result.rows).toHaveLength(0)

      // AND: the identical request no longer authenticates
      const afterRevoke = await bare.get(PROTECTED_URL, {
        headers: { 'x-api-key': created.key },
      })
      expect(afterRevoke.status()).toBe(401)
    }
  )

  // ==========================================================================
  // D4 — self-service scoping. Written as a SCOPING assertion, not a
  // 404-vs-403 one: the guarantee is that no cross-user path exists, and the
  // regression it must catch is a dropped `WHERE referenceId = session.user.id`.
  // ==========================================================================

  test(
    'API-AUTH-API-KEYS-005: a user’s list holds only their own keys, and a revoke aimed at another user’s key leaves it intact',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signIn, signOut, executeQuery }) => {
      // GIVEN: two users, each with a key of their own
      await startServerWithSchema(NOTES_APP)

      await signUp(OWNER)
      const ownerKey = await createKey(page, { name: 'Dana’s analytics export' })
      await signOut()

      await signUp(OTHER)
      const otherKey = await createKey(page, { name: 'Marek’s staging sync' })
      await signOut()

      // WHEN: the first user lists their keys
      await signIn({ email: OWNER.email, password: OWNER.password })
      const ownerList = await page.request.get(LIST_URL)
      expect(ownerList.status()).toBe(200)
      const ownerListBody = await ownerList.text()

      // THEN: they see their own key (positive control — the list is populated,
      // so the exclusion below is a real exclusion and not an empty response)
      expect(ownerListBody).toContain(ownerKey.id)
      // AND: the other user's key is absent
      expect(ownerListBody).not.toContain(otherKey.id)

      // WHEN: the first user aims a revoke at the second user's key id
      const crossUserDelete = await page.request.post(DELETE_URL, {
        data: { keyId: otherKey.id },
      })

      // THEN: the revoke does not succeed
      expect(crossUserDelete.ok()).toBe(false)

      // AND — the assertion that actually matters — the other user's key still
      // exists. A status code alone would not catch a handler that answers with
      // an error after having already deleted the row.
      const survivor = await executeQuery('SELECT id FROM auth.api_key WHERE id = $1', [
        otherKey.id,
      ])
      expect(survivor.rows).toHaveLength(1)

      // AND: the second user still sees it in their own list
      await signOut()
      await signIn({ email: OTHER.email, password: OTHER.password })
      const otherList = await page.request.get(LIST_URL)
      expect(await otherList.text()).toContain(otherKey.id)
    }
  )

  // ==========================================================================
  // D10 — a key inherits its creator's role; a requested grant is never honoured.
  // ==========================================================================

  test(
    'API-AUTH-API-KEYS-006: a member supplying a permissions payload does not obtain an escalated key',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: an app with self-service API keys, and a plain member
      await startServerWithSchema(NOTES_APP)
      const member = await signUp(OWNER)

      // WHEN: the member mints an ordinary key
      // (positive control: keys DO get stored for this user, so the "no stored
      // key carries the marker" assertion below runs over a non-empty set)
      const legitimate = await createKey(page, { name: 'Ordinary member key' })

      // WHEN: the member asks for a permission grant in the request body
      const escalation = await page.request.post(CREATE_URL, {
        data: {
          name: 'Escalation attempt',
          permissions: { [ESCALATION_MARKER]: ['granted'] },
        },
      })

      // THEN: the request is not honoured. Either shape satisfies D10 — the
      // request is refused outright, or it is accepted with the grant stripped —
      // so the contract is asserted on the STORED ROWS, not on this status.
      const rows = await rowsForOwner(executeQuery, member.user.id)
      expect(rows.length).toBeGreaterThanOrEqual(1)
      expect(rows.some((row) => row.id === legitimate.id)).toBe(true)

      // AND: not one of this member's stored keys carries the requested grant.
      // The marker cannot appear in any role-derived permission set, so its
      // presence would mean the request body reached the stored row.
      for (const row of rows) {
        expect(row.permissions ?? '').not.toContain(ESCALATION_MARKER)
      }

      // AND: if the request WAS accepted, it did not hand back an escalated key
      if (escalation.ok()) {
        expect(await escalation.text()).not.toContain(ESCALATION_MARKER)
      }
    }
  )

  // ==========================================================================
  // The guarantees above must hold on the path Sovrium actually uses.
  //
  // The server-only-property guard and the cross-user guard are armed by a client request carrying
  // its headers. This spec asserts both are armed on the call shape the console uses.
  // ==========================================================================

  test(
    'API-AUTH-API-KEYS-007: on the call path in use, the server-only-property and cross-user guards are both armed',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signIn, signOut, executeQuery }) => {
      // GIVEN: two users — the second exists only as a cross-user target
      await startServerWithSchema(NOTES_APP)
      const other = await signUp(OTHER)
      await signOut()
      const owner = await signUp(OWNER)

      // WHEN: the caller supplies a server-only property
      const serverOnly = await page.request.post(CREATE_URL, {
        data: { name: 'Server-only probe', permissions: { table: ['read'] } },
      })

      // THEN: it is refused with 400. A server-only field is never settable by a client.
      expect(serverOnly.status()).toBe(400)

      // WHEN: the caller names another user as the owner
      const crossUser = await page.request.post(CREATE_URL, {
        data: { name: 'Cross-user probe', userId: other.user.id },
      })

      // THEN: it is refused
      expect(crossUser.ok()).toBe(false)

      // AND: no key was created for that other user
      const victimRows = await rowsForOwner(executeQuery, other.user.id)
      expect(victimRows).toHaveLength(0)

      // Positive control: the same request WITHOUT `userId` succeeds and is
      // filed against the CALLER — so the empty result above reflects the guard,
      // not a create endpoint that simply never writes anything.
      const legitimate = await createKey(page, { name: 'Ordinary key' })
      const ownerRows = await rowsForOwner(executeQuery, owner.user.id)
      expect(ownerRows.some((row) => row.id === legitimate.id)).toBe(true)

      // AND: the other user's own list is still empty when they look themselves
      await signOut()
      await signIn({ email: OTHER.email, password: OTHER.password })
      const victimList = await page.request.get(LIST_URL)
      expect(await victimList.text()).not.toContain(legitimate.id)
    }
  )

  // ==========================================================================
  // Surface gating — one credential header, and an explicit opt-in.
  // ==========================================================================

  test(
    'API-AUTH-API-KEYS-008: x-api-key is the sole credential header — the same key as an Authorization Bearer token does not authenticate',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: an app with a minted key
      //
      // Why this is pinned: an API key has one road, the `x-api-key` header. A
      // `Bearer ` authorization resolves neither a key nor a session token, so
      // there is no second credential path.
      await startServerWithSchema(NOTES_APP)
      await signUp(OWNER)
      const created = await createKey(page, { name: 'Header contract key' })
      const origin = await originOf(page)
      const bare = await cookielessContext(origin)

      // WHEN: the key is presented on the documented header
      // THEN: it authenticates — the positive control for the negative below
      const viaApiKeyHeader = await bare.get(PROTECTED_URL, {
        headers: { 'x-api-key': created.key },
      })
      expect(viaApiKeyHeader.status()).toBe(200)

      // WHEN: the identical key is presented as a Bearer token instead
      const viaBearer = await bare.get(PROTECTED_URL, {
        headers: { authorization: `Bearer ${created.key}` },
      })

      // THEN: it does not authenticate
      expect(viaBearer.status()).toBe(401)
    }
  )

  test(
    'API-AUTH-API-KEYS-009: without auth.apiKeys the endpoints answer 404 and no key authenticates',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: the same app with the opt-in withheld
      await startServerWithSchema(NOTES_APP_WITHOUT_API_KEYS)
      await signUp(OWNER)

      // Positive control: the app and the session both work, so the 404s below
      // are the plugin being unmounted — not a broken app or an anonymous caller.
      expect((await page.request.get(PROTECTED_URL)).status()).toBe(200)

      // WHEN: the signed-in user reaches for the API-key endpoints
      // THEN: they do not exist
      expect((await page.request.post(CREATE_URL, { data: { name: 'Nope' } })).status()).toBe(404)
      expect((await page.request.get(LIST_URL)).status()).toBe(404)

      // AND: presenting a key-shaped credential authenticates nothing
      const origin = await originOf(page)
      const bare = await cookielessContext(origin)
      const withKey = await bare.get(PROTECTED_URL, {
        headers: { 'x-api-key': 'sk_a_syntactically_plausible_but_unissued_key_value_000000' },
      })
      expect(withKey.status()).toBe(401)
    }
  )

  // ==========================================================================
  // Account standing — a key must not outlive its owner's right to use it.
  //
  // SEMANTICS PINNED HERE — a ban SUSPENDS a key, it does not destroy it. The key row survives, and
  // an unban restores it. The standing is read in the VALIDATION path, so it covers every ban route
  // by construction.
  //
  // STATUS PINNED HERE — 401, the same answer an anonymous caller gets from
  // -003 and a revoked key gets from -004. The credential fails to
  // AUTHENTICATE, so the request is indistinguishable from a credential-less
  // one. S1's 404 rule governs object-level authorization, which is a
  // different question and is asserted separately by -013.
  // ==========================================================================

  test(
    'API-AUTH-API-KEYS-010: banning the owner through the admin endpoint rejects the key that authenticated a moment earlier',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signIn, signOut, executeQuery }) => {
      // GIVEN: an operator with standing to ban, and a member holding a key
      await startServerWithSchema(NOTES_APP, { adminBootstrap: OPERATOR })
      const owner = await signUp(OWNER)
      const created = await createKey(page, { name: 'Departing employee’s CI key' })
      const origin = await originOf(page)
      const bare = await cookielessContext(origin)

      // Positive control: the key authenticates BEFORE the ban, so the 401
      // below is caused by the ban and not by a bad key or a bad endpoint.
      const beforeBan = await bare.get(PROTECTED_URL, {
        headers: { 'x-api-key': created.key },
      })
      expect(beforeBan.status()).toBe(200)

      // AND: the owner is genuinely not banned yet — otherwise the ban below
      // would be a no-op and this spec could pass without a ban ever landing
      expect(await bannedFlagOf(executeQuery, owner.user.id)).not.toBe(true)

      // WHEN: the operator bans that member
      await signOut()
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      const banned = await page.request.post(BAN_URL, { data: { userId: owner.user.id } })
      expect(banned.status()).toBe(200)

      // THEN: the ban landed in the database — so the assertion below is about
      // a banned account, not about a ban request that quietly did nothing
      expect(await bannedFlagOf(executeQuery, owner.user.id)).toBe(true)

      // AND: the identical keyed request no longer authenticates
      const afterBan = await bare.get(PROTECTED_URL, {
        headers: { 'x-api-key': created.key },
      })
      expect(afterBan.status()).toBe(401)

      // AND: the key row itself survived. A ban suspends the credential, it
      // does not revoke it — this is what -012 then reverses.
      const surviving = await executeQuery('SELECT id FROM auth.api_key WHERE id = $1', [
        created.id,
      ])
      expect(surviving.rows).toHaveLength(1)
    }
  )

  test(
    'API-AUTH-API-KEYS-011: banning the owner through the auth/banUser automation rejects the key that authenticated a moment earlier',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, request, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the same app, plus an automation that bans through the
      // `auth/banUser` action.
      //
      // A SEPARATE spec from -010 because the ban comes by another route, and the key's standing
      // must not depend on which route wrote it.
      await startServerWithSchema({
        ...NOTES_APP,
        automations: [
          {
            name: 'ban-user',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'banUser',
                type: 'auth',
                operator: 'banUser',
                props: { userId: '{{trigger.data.userId}}', reason: '{{trigger.data.reason}}' },
              },
            ],
          },
        ],
      })
      const owner = await signUp(OWNER)
      const created = await createKey(page, { name: 'Compromised integration key' })
      const origin = await originOf(page)
      const bare = await cookielessContext(origin)

      // Positive control: the key authenticates before the ban
      const beforeBan = await bare.get(PROTECTED_URL, {
        headers: { 'x-api-key': created.key },
      })
      expect(beforeBan.status()).toBe(200)

      // WHEN: the automation bans that member
      const run = await request.post('/api/automations/ban-user/webhook', {
        data: { userId: owner.user.id, reason: 'Credential compromise' },
      })
      expect(run.status()).toBe(200)

      // THEN: the ban landed — the automation is not a no-op returning 200
      expect(await bannedFlagOf(executeQuery, owner.user.id)).toBe(true)

      // AND: the identical keyed request no longer authenticates
      const afterBan = await bare.get(PROTECTED_URL, {
        headers: { 'x-api-key': created.key },
      })
      expect(afterBan.status()).toBe(401)
    }
  )

  test(
    'API-AUTH-API-KEYS-012: unbanning the owner restores the same key — a ban suspends a credential, it does not destroy it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signIn, signOut, executeQuery }) => {
      // GIVEN: an operator, and a member whose key currently authenticates
      await startServerWithSchema(NOTES_APP, { adminBootstrap: OPERATOR })
      const owner = await signUp(OWNER)
      const created = await createKey(page, { name: 'Suspended contractor key' })
      const origin = await originOf(page)
      const bare = await cookielessContext(origin)

      const beforeBan = await bare.get(PROTECTED_URL, {
        headers: { 'x-api-key': created.key },
      })
      expect(beforeBan.status()).toBe(200)

      // WHEN: the operator bans, then lifts the ban
      await signOut()
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      expect((await page.request.post(BAN_URL, { data: { userId: owner.user.id } })).status()).toBe(
        200
      )

      // Positive control for the restoration below: the ban really did reject
      // the key, so the 200 at the end is the UNBAN's doing and not a spec that
      // never observed a rejection in the first place.
      const whileBanned = await bare.get(PROTECTED_URL, {
        headers: { 'x-api-key': created.key },
      })
      expect(whileBanned.status()).toBe(401)

      const unbanned = await page.request.post(UNBAN_URL, { data: { userId: owner.user.id } })
      expect(unbanned.status()).toBe(200)

      // THEN: the account's standing is restored in the database
      expect(await bannedFlagOf(executeQuery, owner.user.id)).not.toBe(true)

      // AND: the SAME key — never re-minted, never re-issued — authenticates
      // again. The standing is read live at validation time; a destructive cascade fired on ban
      // would leave this request at 401 forever, with no way to restore the credential and no way
      // for Better Auth's own `banExpires` auto-unban to restore it either.
      const afterUnban = await bare.get(PROTECTED_URL, {
        headers: { 'x-api-key': created.key },
      })
      expect(afterUnban.status()).toBe(200)
    }
  )

  test(
    'API-AUTH-API-KEYS-013: a key’s authority tracks its owner’s CURRENT role — demoting the owner narrows the key without de-authenticating it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signIn, signOut }) => {
      // GIVEN: an admin-only table alongside the open one, an operator, and a
      // member who is promoted to admin and then mints a key while admin.
      //
      // A key's owner is judged at each request, role included: nothing about her standing is
      // frozen into the key at mint time.
      await startServerWithSchema(
        {
          ...NOTES_APP,
          tables: [
            ...NOTES_APP.tables,
            {
              name: 'reports',
              fields: [{ name: 'title', type: 'single-line-text' }],
              permissions: { read: ['admin'] },
            },
          ],
        },
        { adminBootstrap: OPERATOR }
      )
      const owner = await signUp(OWNER)

      await signOut()
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      const promoted = await page.request.post('/api/auth/admin/set-role', {
        data: { userId: owner.user.id, role: 'admin' },
      })
      expect(promoted.status()).toBe(200)

      await signOut()
      await signIn({ email: OWNER.email, password: OWNER.password })
      const created = await createKey(page, { name: 'Admin-era reporting key' })
      const origin = await originOf(page)
      const bare = await cookielessContext(origin)

      // Positive control: while its owner is an admin, the key reaches the
      // admin-only table. Without this the 404 below could mean the table never
      // existed, or that keys never reach it at all.
      const adminEraReports = await bare.get('/api/tables/reports/records', {
        headers: { 'x-api-key': created.key },
      })
      expect(adminEraReports.status()).toBe(200)

      // WHEN: the operator demotes the owner back to member
      await signOut()
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      const demoted = await page.request.post('/api/auth/admin/set-role', {
        data: { userId: owner.user.id, role: 'member' },
      })
      expect(demoted.status()).toBe(200)

      // THEN: the same key no longer reaches the admin-only table. 404, not
      // 401 — the caller IS authenticated, they simply may not see this
      // resource, and S1 forbids confirming that it exists.
      const memberEraReports = await bare.get('/api/tables/reports/records', {
        headers: { 'x-api-key': created.key },
      })
      expect(memberEraReports.status()).toBe(404)

      // AND — the assertion that makes the 404 mean something — the key still
      // AUTHENTICATES. A key that had simply stopped working would produce the
      // same narrowing by accident, and this spec would pass while the feature
      // was broken.
      const memberEraNotes = await bare.get(PROTECTED_URL, {
        headers: { 'x-api-key': created.key },
      })
      expect(memberEraNotes.status()).toBe(200)
    }
  )

  // ==========================================================================
  // One standing check on every door a key opens (-014, -015).
  //
  // A hosted form and an automation acting for a person ask whether that
  // person is still in good standing: not banned, or banned until a date that
  // has passed. Every door an API key opens asks the same question, so the
  // records API (a read and a write) and `/mcp` refuse a banned owner's key
  // with the 401 of a key that does not authenticate, and admit it again the
  // moment the ban no longer holds — lifted by an operator, or run out.
  // ==========================================================================

  test(
    'API-AUTH-API-KEYS-014: a banned owner’s key is refused on a records read, a records write and at /mcp, and lifting the ban opens all three again',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signIn, signOut, executeQuery }) => {
      // GIVEN: an operator, and a member whose key reaches the notes and the MCP server
      await startServerWithSchema(NOTES_APP, {
        adminBootstrap: OPERATOR,
        env: { MCP_ENABLED: 'true' },
      })
      const owner = await signUp(OWNER)
      const created = await createKey(page, { name: 'Field-team sync' })
      const bare = await cookielessContext(await originOf(page))
      const asKey = { 'x-api-key': created.key }
      const discover = (id: number) =>
        bare.post('/mcp', {
          headers: buildMcpRequestHeaders('server/discover', {}, asApiKey(created.key)),
          data: buildMcpRequestBody(id, 'server/discover', {}),
        })
      const file = (title: string) =>
        bare.post(PROTECTED_URL, { headers: asKey, data: { fields: { title } } })

      // AND (control): before any ban, the key reads, writes and reaches /mcp
      expect((await bare.get(PROTECTED_URL, { headers: asKey })).status()).toBe(200)
      expect((await file('Monday crew roster')).status()).toBe(201)
      expect((await discover(1)).status()).toBe(200)

      // WHEN: the operator bans the member
      await signOut()
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      expect((await page.request.post(BAN_URL, { data: { userId: owner.user.id } })).status()).toBe(
        200
      )
      expect(await bannedFlagOf(executeQuery, owner.user.id)).toBe(true)

      // THEN: the read, the write and /mcp all refuse the key as one that does not authenticate
      expect((await bare.get(PROTECTED_URL, { headers: asKey })).status()).toBe(401)
      expect((await file('Tuesday crew roster')).status()).toBe(401)
      expect((await discover(2)).status()).toBe(401)

      // AND: the refused write filed nothing
      const filed = await executeQuery('SELECT title FROM notes ORDER BY title')
      expect(filed.rows.map((row: { title: string }) => row.title)).toEqual(['Monday crew roster'])

      // WHEN: the operator lifts the ban
      expect(
        (await page.request.post(UNBAN_URL, { data: { userId: owner.user.id } })).status()
      ).toBe(200)

      // THEN: the same key reads, writes and reaches /mcp again
      expect((await bare.get(PROTECTED_URL, { headers: asKey })).status()).toBe(200)
      expect((await file('Wednesday crew roster')).status()).toBe(201)
      expect((await discover(3)).status()).toBe(200)
    }
  )

  test(
    'API-AUTH-API-KEYS-015: a ban whose end date has passed no longer refuses the owner’s key, on the records API or at /mcp',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signIn, signOut, executeQuery }) => {
      // GIVEN: a member's key, and an operator who bans her for a week
      await startServerWithSchema(NOTES_APP, {
        adminBootstrap: OPERATOR,
        env: { MCP_ENABLED: 'true' },
      })
      const owner = await signUp(OWNER)
      const created = await createKey(page, { name: 'Field-team sync' })
      const bare = await cookielessContext(await originOf(page))
      const asKey = { 'x-api-key': created.key }
      const discover = (id: number) =>
        bare.post('/mcp', {
          headers: buildMcpRequestHeaders('server/discover', {}, asApiKey(created.key)),
          data: buildMcpRequestBody(id, 'server/discover', {}),
        })
      await signOut()
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      expect(
        (
          await page.request.post(BAN_URL, {
            data: { userId: owner.user.id, banExpiresIn: 7 * 24 * 60 * 60 },
          })
        ).status()
      ).toBe(200)

      // AND (control): while the ban runs, the key is refused
      expect((await bare.get(PROTECTED_URL, { headers: asKey })).status()).toBe(401)

      // WHEN: the week is over — the ban's end date is now in the past, and nobody lifted it
      await executeQuery(
        `UPDATE auth."user" SET ban_expires = NOW() - INTERVAL '1 hour' WHERE id = $1`,
        [owner.user.id]
      )
      expect(await bannedFlagOf(executeQuery, owner.user.id)).toBe(true)

      // THEN: the key reads, writes and reaches /mcp, as a hosted form admits her again
      expect((await bare.get(PROTECTED_URL, { headers: asKey })).status()).toBe(200)
      const filed = await bare.post(PROTECTED_URL, {
        headers: asKey,
        data: { fields: { title: 'Back from leave: crew roster' } },
      })
      expect(filed.status()).toBe(201)
      expect((await discover(1)).status()).toBe(200)
    }
  )

  test(
    'API-AUTH-API-KEYS-016: a key minted without an expiry expires one year after it is created, and a key whose expiry has passed no longer authenticates',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: Dana, a member, mints a key for her reporting script without asking for an expiry
      await startServerWithSchema(NOTES_APP)
      await signUp(OWNER)
      const mintedAt = Date.now()
      const response = await page.request.post(CREATE_URL, {
        data: { name: 'Monthly reporting script' },
      })
      expect(response.status()).toBe(200)
      const created = (await response.json()) as {
        readonly id: string
        readonly key: string
        readonly expiresAt: string | null
      }

      // THEN: the key carries an expiry one year out, in the answer and in the database
      const oneYear = 365 * 24 * 60 * 60 * 1000
      const oneDay = 24 * 60 * 60 * 1000
      expect(created.expiresAt).not.toBeNull()
      const answered = new Date(created.expiresAt ?? 0).getTime()
      expect(answered).toBeGreaterThan(mintedAt + oneYear - oneDay)
      expect(answered).toBeLessThan(mintedAt + oneYear + oneDay)
      const stored = await executeQuery('SELECT expires_at FROM auth.api_key WHERE id = $1', [
        created.id,
      ])
      const storedAt = new Date(
        (stored.rows as ReadonlyArray<{ readonly expires_at: string | Date }>)[0]!.expires_at
      ).getTime()
      expect(Math.abs(storedAt - answered)).toBeLessThan(60_000)

      // AND (control): today the key authenticates
      const bare = await cookielessContext(await originOf(page))
      const asKey = { 'x-api-key': created.key }
      expect((await bare.get(PROTECTED_URL, { headers: asKey })).status()).toBe(200)

      // WHEN: the year is over
      await executeQuery(
        `UPDATE auth.api_key SET expires_at = NOW() - INTERVAL '1 hour' WHERE id = $1`,
        [created.id]
      )

      // THEN: the identical request is refused
      expect((await bare.get(PROTECTED_URL, { headers: asKey })).status()).toBe(401)
    }
  )

  test(
    'API-AUTH-API-KEYS-017: an administrator’s key is refused on the account-management endpoints with 404 and changes nothing, while the same administrator’s session is admitted',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signIn, signOut, executeQuery }) => {
      // GIVEN: Priya, the operator, holds a key for her nightly export; Dana is a member
      await startServerWithSchema(NOTES_APP, { adminBootstrap: OPERATOR })
      const member = await signUp(OWNER)
      await signOut()
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      const adminKey = await createKey(page, { name: 'Nightly export' })
      const bare = await cookielessContext(await originOf(page))
      const asKey = { 'x-api-key': adminKey.key }

      // AND (control): her key authenticates as her, and reads records
      const keySession = await bare.get('/api/auth/get-session', { headers: asKey })
      expect(((await keySession.json()) as { user?: { email?: string } } | null)?.user?.email).toBe(
        OPERATOR.email
      )
      expect((await bare.get(PROTECTED_URL, { headers: asKey })).status()).toBe(200)

      // WHEN: the key is presented to the account-management endpoints
      const listed = await bare.get('/api/auth/admin/list-users', { headers: asKey })
      const promoted = await bare.post('/api/auth/admin/set-role', {
        headers: asKey,
        data: { userId: member.user.id, role: 'admin' },
      })
      const impersonated = await bare.post('/api/auth/admin/impersonate-user', {
        headers: asKey,
        data: { userId: member.user.id },
      })
      const banned = await bare.post(BAN_URL, {
        headers: asKey,
        data: { userId: member.user.id },
      })

      // THEN: each answers 404, as for a route that does not exist
      expect(listed.status()).toBe(404)
      expect(promoted.status()).toBe(404)
      expect(impersonated.status()).toBe(404)
      expect(banned.status()).toBe(404)

      // AND: nothing changed — Dana is still a member, not banned, and nobody holds her session
      const role = await executeQuery('SELECT role FROM auth."user" WHERE id = $1', [
        member.user.id,
      ])
      expect(role.rows).toEqual([{ role: 'member' }])
      expect(await bannedFlagOf(executeQuery, member.user.id)).not.toBe(true)
      const impersonations = await executeQuery(
        'SELECT id FROM auth.session WHERE user_id = $1 AND impersonated_by IS NOT NULL',
        [member.user.id]
      )
      expect(impersonations.rows).toHaveLength(0)

      // AND (control): the same administrator, signed in, lists the accounts
      const bySession = await page.request.get('/api/auth/admin/list-users')
      expect(bySession.status()).toBe(200)
    }
  )

  test(
    'API-AUTH-API-KEYS-018: a key is refused with 404 on every organisation and group change, even when its owner holds an owner membership',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: Dana, a member whose organisation membership is recorded as `owner`, holds a key for
      // her sync script
      await startServerWithSchema(NOTES_APP)
      const owner = await signUp(OWNER)
      await executeQuery("UPDATE auth.member SET role = 'owner' WHERE user_id = $1", [
        owner.user.id,
      ])
      const created = await createKey(page, { name: 'Roster sync' })
      const bare = await cookielessContext(await originOf(page))
      const asKey = { 'x-api-key': created.key }

      // AND (control): the key authenticates and reads records
      expect((await bare.get(PROTECTED_URL, { headers: asKey })).status()).toBe(200)

      // WHEN: the key is presented to the organisation's change endpoints,
      // naming the app's organisation as a key-held request must
      const organization = await executeQuery('SELECT id FROM auth.organization')
      const organizationId = (organization.rows as ReadonlyArray<{ readonly id: string }>)[0]?.id
      expect(organizationId).toBeTruthy()
      const createdTeam = await bare.post('/api/auth/organization/create-team', {
        headers: asKey,
        data: { name: 'shadow-team', organizationId },
      })
      const invited = await bare.post('/api/auth/organization/invite-member', {
        headers: asKey,
        data: { email: 'friend@elsewhere.example', role: 'admin', organizationId },
      })

      // THEN: each answers 404, as for a route that does not exist, and nothing was written
      expect(createdTeam.status()).toBe(404)
      expect(invited.status()).toBe(404)
      const teams = await executeQuery("SELECT id FROM auth.team WHERE name = 'shadow-team'")
      expect(teams.rows).toHaveLength(0)
      const invitations = await executeQuery(
        "SELECT id FROM auth.invitation WHERE email = 'friend@elsewhere.example'"
      )
      expect(invitations.rows).toHaveLength(0)
    }
  )

  test(
    'API-AUTH-API-KEYS-019: an administrator’s key cannot invite anyone, and no account is created for the address it names',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: Priya, the operator, holds a key for her nightly export
      await startServerWithSchema(NOTES_APP, { adminBootstrap: OPERATOR })
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      const adminKey = await createKey(page, { name: 'Nightly export' })
      const bare = await cookielessContext(await originOf(page))
      const asKey = { 'x-api-key': adminKey.key }

      // AND (control): her key authenticates and reads records
      expect((await bare.get(PROTECTED_URL, { headers: asKey })).status()).toBe(200)

      // WHEN: the key asks to invite a new administrator
      const invited = await bare.post('/api/auth/admin/invite-user', {
        headers: asKey,
        data: { email: 'new.admin@elsewhere.example', name: 'New Admin', role: 'admin' },
      })

      // THEN: it answers 404, and no account exists for that address
      expect(invited.status()).toBe(404)
      const accounts = await executeQuery(
        `SELECT id FROM auth."user" WHERE email = 'new.admin@elsewhere.example'`
      )
      expect(accounts.rows).toHaveLength(0)
    }
  )

  test(
    'API-AUTH-API-KEYS-020: a key is refused with 404 on a notification preference whoever owns it, and nothing is stored, while the administrator’s session still sets it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signIn, signOut, executeQuery }) => {
      // GIVEN: Dana, a member, and Priya, the operator, each hold a key
      await startServerWithSchema(NOTES_APP, { adminBootstrap: OPERATOR })
      await signUp(OWNER)
      const memberKey = await createKey(page, { name: 'Notes sync' })
      await signOut()
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      const adminKey = await createKey(page, { name: 'Nightly export' })
      const bare = await cookielessContext(await originOf(page))

      // AND (control): both keys authenticate and read records
      expect(
        (await bare.get(PROTECTED_URL, { headers: { 'x-api-key': memberKey.key } })).status()
      ).toBe(200)
      expect(
        (await bare.get(PROTECTED_URL, { headers: { 'x-api-key': adminKey.key } })).status()
      ).toBe(200)

      // WHEN: each key turns off the weekly digest through the profile endpoint
      const byMemberKey = await bare.post('/api/auth/update-user', {
        headers: { 'x-api-key': memberKey.key },
        data: { notifyWeeklyDigest: false },
      })
      const byAdminKey = await bare.post('/api/auth/update-user', {
        headers: { 'x-api-key': adminKey.key },
        data: { notifyWeeklyDigest: false },
      })

      // THEN: both answer 404, as for a route that does not exist: a key
      // reaches no account route but the session read and its own revocation
      expect(byMemberKey.status()).toBe(404)
      expect(byAdminKey.status()).toBe(404)

      // AND: neither account's preference changed
      const stored = await executeQuery(
        'SELECT notify_weekly_digest FROM auth."user" WHERE email IN ($1, $2)',
        [OWNER.email, OPERATOR.email]
      )
      expect(
        (stored.rows as ReadonlyArray<{ notify_weekly_digest: unknown }>).map((row) =>
          Boolean(row.notify_weekly_digest)
        )
      ).toEqual([true, true])

      // AND (control): the administrator, signed in, turns her digest off
      const bySession = await page.request.post('/api/auth/update-user', {
        data: { notifyWeeklyDigest: false },
      })
      expect(bySession.status()).toBe(200)
      const after = await executeQuery(
        'SELECT notify_weekly_digest FROM auth."user" WHERE email = $1',
        [OPERATOR.email]
      )
      expect(
        Boolean(
          (after.rows as ReadonlyArray<{ notify_weekly_digest: unknown }>)[0]?.notify_weekly_digest
        )
      ).toBe(false)
    }
  )

  test(
    'API-AUTH-API-KEYS-021: a key is refused with 404 on the account deletion request and nothing is stored or mailed for it, while the owner’s session is admitted',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: Dana, a member, holds a key for her sync script, on an app that
      // lets an account ask for its own deletion
      await startServerWithSchema(NOTES_APP)
      const member = await signUp(OWNER)
      const created = await createKey(page, { name: 'Notes sync' })
      const bare = await cookielessContext(await originOf(page))
      const asKey = { 'x-api-key': created.key }

      // AND (control): the key authenticates and reads records
      expect((await bare.get(PROTECTED_URL, { headers: asKey })).status()).toBe(200)

      // WHEN: the key asks for the account to be deleted
      const askedByKey = await bare.post('/api/auth/delete-user', { headers: asKey, data: {} })

      // THEN: it answers 404, as for a route that does not exist
      expect(askedByKey.status()).toBe(404)

      // AND: no deletion token was stored, and the account stands
      const tokens = await executeQuery(
        `SELECT identifier FROM auth.verification WHERE identifier LIKE 'delete-account-%' AND value = $1`,
        [member.user.id]
      )
      expect(tokens.rows).toHaveLength(0)
      const accounts = await executeQuery('SELECT id FROM auth."user" WHERE id = $1', [
        member.user.id,
      ])
      expect(accounts.rows).toHaveLength(1)

      // AND (control): Dana, signed in, asks for the deletion and is answered —
      // the door is open, so the refusal above is the key's
      const askedBySession = await page.request.post('/api/auth/delete-user', { data: {} })
      expect(askedBySession.status()).toBe(200)
      const afterSession = await executeQuery(
        `SELECT identifier FROM auth.verification WHERE identifier LIKE 'delete-account-%' AND value = $1`,
        [member.user.id]
      )
      expect(afterSession.rows).toHaveLength(1)
    }
  )

  // ==========================================================================
  // The key boundary on /api/auth/*: a key reads its own session and revokes
  // itself, and reaches nothing else there. A key that could mint keys, enrol a
  // passkey or change the account would outlive its own revocation.
  // ==========================================================================

  test(
    'API-AUTH-API-KEYS-022: on the account routes a key reads its own session and revokes itself, and once revoked it no longer authenticates',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: Dana holds a key for her command-line tool, which signs in with
      // it and signs out by revoking it
      await startServerWithSchema(NOTES_APP)
      const owner = await signUp(OWNER)
      const created = await createKey(page, { name: 'Command-line login' })
      const bare = await cookielessContext(await originOf(page))
      const asKey = { 'x-api-key': created.key }

      // WHEN: the tool reads the session the key stands for
      const session = await bare.get('/api/auth/get-session', { headers: asKey })

      // THEN: it answers 200 with Dana's account
      expect(session.status()).toBe(200)
      const body = (await session.json()) as { user?: { id?: string; email?: string } } | null
      expect(body?.user?.id).toBe(owner.user.id)
      expect(body?.user?.email).toBe(OWNER.email)

      // WHEN: the tool revokes the very key it presents
      const revoked = await bare.post(DELETE_URL, {
        headers: asKey,
        data: { keyId: created.id },
      })

      // THEN: the revocation succeeds, the row is gone, and the key opens nothing any more
      expect(revoked.status()).toBe(200)
      const rows = await executeQuery('SELECT id FROM auth.api_key WHERE id = $1', [created.id])
      expect(rows.rows).toHaveLength(0)
      expect((await bare.get(PROTECTED_URL, { headers: asKey })).status()).toBe(401)
    }
  )

  test(
    'API-AUTH-API-KEYS-023: a key never mints, lists, reads, edits or revokes another key: each answers 404 and the owner keeps exactly the keys she had',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: Dana holds two keys, one for a reporting script that leaked and
      // one for her nightly backup
      await startServerWithSchema(NOTES_APP)
      const owner = await signUp(OWNER)
      const leaked = await createKey(page, { name: 'Reporting script' })
      const backup = await createKey(page, { name: 'Nightly backup job' })
      const bare = await cookielessContext(await originOf(page))
      const asLeaked = { 'x-api-key': leaked.key }
      const before = await keyIdsOf(executeQuery, owner.user.id)
      expect(before).toEqual([leaked.id, backup.id].toSorted())

      // AND (control): the leaked key authenticates and reads records
      expect((await bare.get(PROTECTED_URL, { headers: asLeaked })).status()).toBe(200)

      // WHEN: the leaked key asks for a fresh key, for the list, for the other
      // key, to rename the other key, and to revoke it
      const minted = await bare.post(CREATE_URL, {
        headers: asLeaked,
        data: { name: 'Spare key' },
      })
      const listed = await bare.get(LIST_URL, { headers: asLeaked })
      const read = await bare.get(`${GET_URL}?id=${backup.id}`, { headers: asLeaked })
      const renamed = await bare.post(UPDATE_KEY_URL, {
        headers: asLeaked,
        data: { keyId: backup.id, name: 'Renamed by the leaked key' },
      })
      const revokedOther = await bare.post(DELETE_URL, {
        headers: asLeaked,
        data: { keyId: backup.id },
      })

      // THEN: each answers 404, as for a route that does not exist
      expect(minted.status()).toBe(404)
      expect(listed.status()).toBe(404)
      expect(read.status()).toBe(404)
      expect(renamed.status()).toBe(404)
      expect(revokedOther.status()).toBe(404)

      // AND: no key was added and none removed, the backup key keeps its name,
      // and it still authenticates
      expect(await keyIdsOf(executeQuery, owner.user.id)).toEqual(before)
      const name = await executeQuery('SELECT name FROM auth.api_key WHERE id = $1', [backup.id])
      expect(name.rows).toEqual([{ name: 'Nightly backup job' }])
      expect(
        (await bare.get(PROTECTED_URL, { headers: { 'x-api-key': backup.key } })).status()
      ).toBe(200)

      // AND (control): Dana, signed in, mints a key and lists both of hers
      const bySession = await createKey(page, { name: 'Replacement reporting key' })
      expect(await (await page.request.get(LIST_URL)).text()).toContain(bySession.id)
    }
  )

  test(
    'API-AUTH-API-KEYS-024: a key is refused with 404 on every account-security route, and the account, its sessions and its sign-in methods are unchanged',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: an app with two-step verification, device sign-in and emailed
      // codes mounted, and Dana holding a key for her sync script
      await startServerWithSchema(ACCOUNT_SURFACE_APP)
      const owner = await signUp(OWNER)
      const created = await createKey(page, { name: 'Notes sync' })
      const bare = await cookielessContext(await originOf(page))
      const asKey = { 'x-api-key': created.key }
      const sessionsBefore = await executeQuery('SELECT id FROM auth.session WHERE user_id = $1', [
        owner.user.id,
      ])

      // AND: a device somewhere asks to be signed in, and shows its code
      const device = await (
        await bare.post('/api/auth/device/code', { data: { client_id: 'sovrium-cli' } })
      ).json()
      const userCode = (device as { readonly user_code: string }).user_code
      expect(userCode.length).toBeGreaterThan(0)

      // AND (control): the key authenticates and reads records
      expect((await bare.get(PROTECTED_URL, { headers: asKey })).status()).toBe(200)

      // WHEN: the key is presented to the routes that change who can sign in as Dana
      const refused = {
        updateUser: await bare.post('/api/auth/update-user', {
          headers: asKey,
          data: { name: 'Taken Over' },
        }),
        enableTwoFactor: await bare.post('/api/auth/two-factor/enable', {
          headers: asKey,
          data: { password: OWNER.password },
        }),
        linkSocial: await bare.post('/api/auth/link-social', {
          headers: asKey,
          data: { provider: 'github', callbackURL: '/' },
        }),
        unlinkAccount: await bare.post('/api/auth/unlink-account', {
          headers: asKey,
          data: { providerId: 'credential' },
        }),
        listSessions: await bare.get('/api/auth/list-sessions', { headers: asKey }),
        deviceSessions: await bare.get('/api/auth/multi-session/list-device-sessions', {
          headers: asKey,
        }),
        requestEmailChange: await bare.post('/api/auth/email-otp/request-email-change', {
          headers: asKey,
          data: { newEmail: 'dana.new@elsewhere.example' },
        }),
        claimDevice: await bare.get(`/api/auth/device?user_code=${encodeURIComponent(userCode)}`, {
          headers: asKey,
        }),
        approveDevice: await bare.post('/api/auth/device/approve', {
          headers: asKey,
          data: { userCode },
        }),
        signOut: await bare.post('/api/auth/sign-out', { headers: asKey, data: {} }),
      }

      // THEN: every one answers 404, as for a route that does not exist
      expect(
        Object.fromEntries(Object.entries(refused).map(([route, r]) => [route, r.status()]))
      ).toEqual({
        updateUser: 404,
        enableTwoFactor: 404,
        linkSocial: 404,
        unlinkAccount: 404,
        listSessions: 404,
        deviceSessions: 404,
        requestEmailChange: 404,
        claimDevice: 404,
        approveDevice: 404,
        signOut: 404,
      })

      // AND: nothing changed: the name, the sign-in methods, the address, the sessions, the keys
      const user = await executeQuery('SELECT name, email FROM auth."user" WHERE id = $1', [
        owner.user.id,
      ])
      expect(user.rows).toEqual([{ name: OWNER.name, email: OWNER.email }])
      const twoFactor = await executeQuery('SELECT id FROM auth.two_factor WHERE user_id = $1', [
        owner.user.id,
      ])
      expect(twoFactor.rows).toHaveLength(0)
      const accounts = await executeQuery(
        'SELECT provider_id FROM auth.account WHERE user_id = $1',
        [owner.user.id]
      )
      expect(accounts.rows).toEqual([{ provider_id: 'credential' }])
      const sessionsAfter = await executeQuery('SELECT id FROM auth.session WHERE user_id = $1', [
        owner.user.id,
      ])
      expect(sessionsAfter.rows).toEqual(sessionsBefore.rows)
      expect(await keyIdsOf(executeQuery, owner.user.id)).toEqual([created.id])

      // AND (control): Dana's own session lists her sessions, and the key still reads records
      expect((await page.request.get('/api/auth/list-sessions')).status()).toBe(200)
      expect((await bare.get(PROTECTED_URL, { headers: asKey })).status()).toBe(200)
    }
  )

  test(
    'API-AUTH-API-KEYS-025: adding a key emails the account a notice naming the key and saying what to do if it was not them, without the key itself',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, mailpit }) => {
      // GIVEN: Dana, whose address reaches the test mailbox, signed in
      await startServerWithSchema(NOTES_APP)
      const dana = mailpit.email('dana')
      await signUp({ ...OWNER, email: dana })

      // WHEN: a key named for her deploy job is added to her account
      const created = await createKey(page, { name: 'CI deploy pipeline' })

      // THEN: she receives a notice that a key was added to her account
      const notice = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === dana && /new API key/i.test(e.Subject)
      )
      expect(notice.Subject).toBe('A new API key was added to your api-keys-app account')

      // AND: it names the key and tells her what to do if it was not her
      const body = notice.Text || notice.HTML
      expect(body).toContain('CI deploy pipeline')
      expect(body).toMatch(/revoke/i)
      expect(body).toMatch(/password/i)

      // AND: the key itself is nowhere in the message
      expect(`${notice.Subject}${notice.Text}${notice.HTML}`).not.toContain(created.key)
    }
  )

  // ==========================================================================
  // D16 — a dead key leaves a trace its owner can read: revoked or expired, it
  // is listed with `includeRevoked` for 30 days, each refused use counted.
  // ==========================================================================

  test(
    'API-AUTH-API-KEYS-026: revoking a key leaves a trace its owner alone lists with includeRevoked, naming the key, when and why it stopped, and no refused use yet',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signIn, signOut }) => {
      // GIVEN: Marek holds an account, and Dana a key she is about to revoke
      await startServerWithSchema(NOTES_APP)
      await signUp(OTHER)
      await signOut()
      await signUp(OWNER)
      const created = await createKey(page, { name: 'Claude Desktop' })
      const beforeRevoke = Date.now()

      // WHEN: Dana revokes it
      expect((await page.request.post(DELETE_URL, { data: { keyId: created.id } })).status()).toBe(
        200
      )

      // THEN: her list with includeRevoked shows the key as revoked, with no refused use yet
      const withRevoked = await listWithRevoked(page)
      expect(withRevoked.apiKeys.map((key) => key.id)).not.toContain(created.id)
      const trace = withRevoked.revokedApiKeys.find((key) => key.id === created.id)
      expect(trace).toMatchObject({
        name: 'Claude Desktop',
        reason: 'revoked',
        refusedCount: 0,
        lastRefusedAt: null,
      })
      expect(new Date(trace?.revokedAt ?? 0).getTime()).toBeGreaterThanOrEqual(beforeRevoke - 5000)

      // AND: the trace never carries the key
      expect(JSON.stringify(withRevoked)).not.toContain(created.key)

      // AND: her plain list is unchanged, without the key and without any trace
      const plain = (await (await page.request.get(LIST_URL)).json()) as Record<string, unknown>
      expect(plain).not.toHaveProperty('revokedApiKeys')
      expect(JSON.stringify(plain)).not.toContain(created.id)

      // AND: Marek's list with includeRevoked does not show Dana's trace
      await signOut()
      await signIn({ email: OTHER.email, password: OTHER.password })
      const marekList = await listWithRevoked(page)
      expect(marekList.revokedApiKeys).toEqual([])
      expect(JSON.stringify(marekList)).not.toContain(created.id)
    }
  )

  test(
    'API-AUTH-API-KEYS-027: each request presenting a revoked key is refused with 401 on the records API and at /mcp, and its owner’s trace counts every one and the last one’s time',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: Dana revoked the key her MCP client still holds
      await startServerWithSchema(NOTES_APP, { env: { MCP_ENABLED: 'true' } })
      await signUp(OWNER)
      const created = await createKey(page, { name: 'Claude Desktop' })
      const bare = await cookielessContext(await originOf(page))
      const asKey = { 'x-api-key': created.key }
      expect((await bare.get(PROTECTED_URL, { headers: asKey })).status()).toBe(200)
      expect((await page.request.post(DELETE_URL, { data: { keyId: created.id } })).status()).toBe(
        200
      )
      const beforeRefusals = Date.now()

      // WHEN: her client keeps presenting it, twice on the records API and once at /mcp
      const refusals = [
        await bare.get(PROTECTED_URL, { headers: asKey }),
        await bare.post(PROTECTED_URL, { headers: asKey, data: { fields: { title: 'Retry' } } }),
        await bare.post('/mcp', {
          headers: buildMcpRequestHeaders('server/discover', {}, asApiKey(created.key)),
          data: buildMcpRequestBody(1, 'server/discover', {}),
        }),
      ]

      // THEN: each is refused with 401, as before
      expect(refusals.map((response) => response.status())).toEqual([401, 401, 401])

      // AND: her trace counts the three refused uses and the time of the last one
      const trace = (await listWithRevoked(page)).revokedApiKeys.find(
        (key) => key.id === created.id
      )
      expect(trace?.refusedCount).toBe(3)
      expect(new Date(trace?.lastRefusedAt ?? 0).getTime()).toBeGreaterThanOrEqual(
        beforeRefusals - 5000
      )
    }
  )

  test(
    'API-AUTH-API-KEYS-028: an expired key leaves the same trace, marked expired, and its refused uses are counted',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: Dana's reporting key, which authenticates today
      await startServerWithSchema(NOTES_APP)
      await signUp(OWNER)
      const created = await createKey(page, { name: 'Monthly reporting script' })
      const bare = await cookielessContext(await originOf(page))
      const asKey = { 'x-api-key': created.key }
      expect((await bare.get(PROTECTED_URL, { headers: asKey })).status()).toBe(200)

      // WHEN: its year is over and the script presents it
      await executeQuery(
        `UPDATE auth.api_key SET expires_at = NOW() - INTERVAL '1 hour' WHERE id = $1`,
        [created.id]
      )
      const refused = await bare.get(PROTECTED_URL, { headers: asKey })

      // THEN: it is refused with 401
      expect(refused.status()).toBe(401)

      // AND: her list with includeRevoked shows it as expired, with that refused use counted
      const trace = (await listWithRevoked(page)).revokedApiKeys.find(
        (key) => key.id === created.id
      )
      expect(trace).toMatchObject({
        name: 'Monthly reporting script',
        reason: 'expired',
        refusedCount: 1,
      })
    }
  )

  test(
    'API-AUTH-API-KEYS-029: a key that never existed is refused with 401 and records nothing for anybody',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: Dana holds one trace, of a key she revoked
      await startServerWithSchema(NOTES_APP)
      await signUp(OWNER)
      const created = await createKey(page, { name: 'Claude Desktop' })
      expect((await page.request.post(DELETE_URL, { data: { keyId: created.id } })).status()).toBe(
        200
      )
      const tracesBefore = await tombstoneCount(executeQuery)
      // Positive control: the revocation did leave a trace, so the zero below is a real zero
      expect(tracesBefore).toBe(1)

      // WHEN: a client presents keys nobody ever minted, one shaped like hers
      const bare = await cookielessContext(await originOf(page))
      const forged = [`${created.key.slice(0, -4)}zzzz`, 'not-a-key-at-all']
      const answers: number[] = []
      for (const key of forged) {
        answers.push((await bare.get(PROTECTED_URL, { headers: { 'x-api-key': key } })).status())
      }

      // THEN: each is refused with 401
      expect(answers).toEqual([401, 401])

      // AND: nothing was recorded: no new trace, and hers counts no refused use
      expect(await tombstoneCount(executeQuery)).toBe(tracesBefore)
      const trace = (await listWithRevoked(page)).revokedApiKeys.find(
        (key) => key.id === created.id
      )
      expect(trace?.refusedCount).toBe(0)
    }
  )

  test(
    'API-AUTH-API-KEYS-030: thirty days after a key stopped working its trace is gone and presenting it records nothing, while a younger trace is still listed',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: Dana revoked two keys, one 31 days ago and one 29 days ago
      await startServerWithSchema(NOTES_APP)
      await signUp(OWNER)
      const old = await createKey(page, { name: 'Spring survey sync' })
      const recent = await createKey(page, { name: 'Summer survey sync' })
      for (const key of [old, recent]) {
        expect((await page.request.post(DELETE_URL, { data: { keyId: key.id } })).status()).toBe(
          200
        )
      }
      await executeQuery(
        `UPDATE auth.api_key_tombstone SET revoked_at = NOW() - INTERVAL '31 days' WHERE id = $1`,
        [old.id]
      )
      await executeQuery(
        `UPDATE auth.api_key_tombstone SET revoked_at = NOW() - INTERVAL '29 days' WHERE id = $1`,
        [recent.id]
      )

      // WHEN: a client presents the older key, and Dana lists her traces
      const bare = await cookielessContext(await originOf(page))
      const refused = await bare.get(PROTECTED_URL, { headers: { 'x-api-key': old.key } })
      const listed = (await listWithRevoked(page)).revokedApiKeys.map((key) => key.id)

      // THEN: the older key is refused, and its trace is gone from the list and the store
      expect(refused.status()).toBe(401)
      expect(listed).not.toContain(old.id)
      const stored = await executeQuery('SELECT id FROM auth.api_key_tombstone WHERE id = $1', [
        old.id,
      ])
      expect(stored.rows).toHaveLength(0)

      // AND: the younger trace is still listed
      expect(listed).toContain(recent.id)
    }
  )

  test(
    'API-AUTH-API-KEYS-031: removing the account deletes every trace of its keys, and another account’s traces stay',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, signIn, signOut, executeQuery }) => {
      // GIVEN: Dana and Marek each revoked a key, and an operator who removes accounts
      await startServerWithSchema(NOTES_APP, { adminBootstrap: OPERATOR })
      const other = await signUp(OTHER)
      const marekKey = await createKey(page, { name: 'Staging sync' })
      await page.request.post(DELETE_URL, { data: { keyId: marekKey.id } })
      await signOut()
      const owner = await signUp(OWNER)
      const danaKey = await createKey(page, { name: 'Claude Desktop' })
      await page.request.post(DELETE_URL, { data: { keyId: danaKey.id } })
      await signOut()
      const tracesOf = async (userId: string) =>
        (
          await executeQuery('SELECT id FROM auth.api_key_tombstone WHERE reference_id = $1', [
            userId,
          ])
        ).rows.length
      // Positive control: both revocations left a trace
      expect(await tracesOf(owner.user.id)).toBe(1)
      expect(await tracesOf(other.user.id)).toBe(1)

      // WHEN: the operator removes Dana's account
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      const removed = await page.request.post('/api/auth/admin/remove-user', {
        data: { userId: owner.user.id },
      })
      expect(removed.status()).toBe(200)

      // THEN: no trace of her keys remains
      expect(await tracesOf(owner.user.id)).toBe(0)

      // AND: Marek's trace is untouched
      expect(await tracesOf(other.user.id)).toBe(1)
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one workflow over the whole feature. No visual
  // baseline: this is an API surface, not a rendered one.
  // ==========================================================================

  test(
    'API-AUTH-API-KEYS-REGRESSION: a user creates a key, authenticates with it, stays scoped to their own keys, is refused an escalation, and revokes it',
    { tag: ['@regression', '@domain:auth'] },
    async ({
      page,
      startServerWithSchema,
      signUp,
      signIn,
      signOut,
      executeQuery,
      request,
      mailpit,
    }) => {
      test.setTimeout(90_000)

      await startServerWithSchema(NOTES_APP)

      const other = await signUp(OTHER)
      const otherKey = await createKey(page, { name: 'Marek’s staging sync' })
      await signOut()

      const owner = await signUp(OWNER)
      const origin = await originOf(page)
      const bare = await cookielessContext(origin)

      let created = { id: '', key: '' }

      await test.step('API-AUTH-API-KEYS-001: the plaintext value is returned once and never listed again', async () => {
        created = await createKey(page, { name: 'CI deploy pipeline' })
        expect(created.key.length).toBeGreaterThan(0)

        const listBody = await (await page.request.get(LIST_URL)).text()
        expect(listBody).toContain(created.id)
        expect(listBody).not.toContain(created.key)
      })

      await test.step('API-AUTH-API-KEYS-002: the stored key is the base64url SHA-256 digest, not the issued value', async () => {
        const result = await executeQuery('SELECT key FROM auth.api_key WHERE id = $1', [
          created.id,
        ])
        const rows = result.rows as ReadonlyArray<{ readonly key: string }>
        expect(rows).toHaveLength(1)
        expect(rows[0]!.key).not.toBe(created.key)
        expect(rows[0]!.key).toBe(createHash('sha256').update(created.key).digest('base64url'))
      })

      await test.step('API-AUTH-API-KEYS-016: a key minted without an expiry expires one year out, and an expired key no longer authenticates', async () => {
        const mintedAt = Date.now()
        const response = await page.request.post(CREATE_URL, {
          data: { name: 'Monthly reporting script' },
        })
        expect(response.status()).toBe(200)
        const yearly = (await response.json()) as {
          readonly id: string
          readonly key: string
          readonly expiresAt: string | null
        }
        const oneYear = 365 * 24 * 60 * 60 * 1000
        const oneDay = 24 * 60 * 60 * 1000
        const answered = new Date(yearly.expiresAt ?? 0).getTime()
        expect(answered).toBeGreaterThan(mintedAt + oneYear - oneDay)
        expect(answered).toBeLessThan(mintedAt + oneYear + oneDay)
        const asKey = { 'x-api-key': yearly.key }
        expect((await bare.get(PROTECTED_URL, { headers: asKey })).status()).toBe(200)
        await executeQuery(
          `UPDATE auth.api_key SET expires_at = NOW() - INTERVAL '1 hour' WHERE id = $1`,
          [yearly.id]
        )
        expect((await bare.get(PROTECTED_URL, { headers: asKey })).status()).toBe(401)
      })

      await test.step('API-AUTH-API-KEYS-018: a key is refused on every organisation change, even when its owner holds a recorded owner membership', async () => {
        await executeQuery("UPDATE auth.member SET role = 'owner' WHERE user_id = $1", [
          owner.user.id,
        ])
        const rosterKey = await createKey(page, { name: 'Roster sync' })
        const asKey = { 'x-api-key': rosterKey.key }
        expect((await bare.get(PROTECTED_URL, { headers: asKey })).status()).toBe(200)
        const organization = await executeQuery('SELECT id FROM auth.organization')
        const organizationId = (organization.rows as ReadonlyArray<{ readonly id: string }>)[0]?.id
        expect(organizationId).toBeTruthy()
        const createdTeam = await bare.post('/api/auth/organization/create-team', {
          headers: asKey,
          data: { name: 'shadow-team', organizationId },
        })
        const invited = await bare.post('/api/auth/organization/invite-member', {
          headers: asKey,
          data: { email: 'friend@elsewhere.example', role: 'admin', organizationId },
        })
        expect([createdTeam.status(), invited.status()]).toEqual([404, 404])
        const teams = await executeQuery("SELECT id FROM auth.team WHERE name = 'shadow-team'")
        expect(teams.rows).toHaveLength(0)
        const invitations = await executeQuery(
          "SELECT id FROM auth.invitation WHERE email = 'friend@elsewhere.example'"
        )
        expect(invitations.rows).toHaveLength(0)
      })

      await test.step('API-AUTH-API-KEYS-003 + API-AUTH-API-KEYS-008: the key authenticates on x-api-key from a cookie-free context, and not as a Bearer token', async () => {
        expect((await bare.get(PROTECTED_URL)).status()).toBe(401)
        expect(
          (await bare.get(PROTECTED_URL, { headers: { 'x-api-key': created.key } })).status()
        ).toBe(200)
        expect(
          (
            await bare.get(PROTECTED_URL, {
              headers: { authorization: `Bearer ${created.key}` },
            })
          ).status()
        ).toBe(401)
      })

      await test.step('API-AUTH-API-KEYS-005: the list is scoped to the caller, and a cross-user revoke leaves the target intact', async () => {
        const listBody = await (await page.request.get(LIST_URL)).text()
        expect(listBody).toContain(created.id)
        expect(listBody).not.toContain(otherKey.id)

        const crossUserDelete = await page.request.post(DELETE_URL, {
          data: { keyId: otherKey.id },
        })
        expect(crossUserDelete.ok()).toBe(false)
        const survivor = await executeQuery('SELECT id FROM auth.api_key WHERE id = $1', [
          otherKey.id,
        ])
        expect(survivor.rows).toHaveLength(1)
      })

      await test.step('API-AUTH-API-KEYS-006 + API-AUTH-API-KEYS-007: a requested permission grant and a cross-user owner are both refused on this call path', async () => {
        expect(
          (
            await page.request.post(CREATE_URL, {
              data: {
                name: 'Escalation attempt',
                permissions: { [ESCALATION_MARKER]: ['granted'] },
              },
            })
          ).status()
        ).toBe(400)

        const crossUser = await page.request.post(CREATE_URL, {
          data: { name: 'Cross-user probe', userId: other.user.id },
        })
        expect(crossUser.ok()).toBe(false)

        const ownerRows = await rowsForOwner(executeQuery, owner.user.id)
        expect(ownerRows.length).toBeGreaterThanOrEqual(1)
        for (const row of ownerRows) {
          expect(row.permissions ?? '').not.toContain(ESCALATION_MARKER)
        }
      })

      await test.step('API-AUTH-API-KEYS-022: a key reads its own session and revokes itself, and once revoked it no longer authenticates', async () => {
        const cliKey = await createKey(page, { name: 'Command-line login' })
        const asCliKey = { 'x-api-key': cliKey.key }
        const session = await bare.get('/api/auth/get-session', { headers: asCliKey })
        expect(session.status()).toBe(200)
        expect(((await session.json()) as { user?: { id?: string } } | null)?.user?.id).toBe(
          owner.user.id
        )
        expect(
          (await bare.post(DELETE_URL, { headers: asCliKey, data: { keyId: cliKey.id } })).status()
        ).toBe(200)
        const gone = await executeQuery('SELECT id FROM auth.api_key WHERE id = $1', [cliKey.id])
        expect(gone.rows).toHaveLength(0)
        expect((await bare.get(PROTECTED_URL, { headers: asCliKey })).status()).toBe(401)
      })

      await test.step('API-AUTH-API-KEYS-023: a key never mints, lists, reads, edits or revokes another key, and the owner keeps exactly the keys she had', async () => {
        const leaked = await createKey(page, { name: 'Reporting script' })
        const asLeaked = { 'x-api-key': leaked.key }
        const before = await keyIdsOf(executeQuery, owner.user.id)
        expect((await bare.get(PROTECTED_URL, { headers: asLeaked })).status()).toBe(200)
        const answers = [
          await bare.post(CREATE_URL, { headers: asLeaked, data: { name: 'Spare key' } }),
          await bare.get(LIST_URL, { headers: asLeaked }),
          await bare.get(`${GET_URL}?id=${created.id}`, { headers: asLeaked }),
          await bare.post(UPDATE_KEY_URL, {
            headers: asLeaked,
            data: { keyId: created.id, name: 'Renamed by the leaked key' },
          }),
          await bare.post(DELETE_URL, { headers: asLeaked, data: { keyId: created.id } }),
        ].map((answer) => answer.status())
        expect(answers).toEqual([404, 404, 404, 404, 404])
        expect(await keyIdsOf(executeQuery, owner.user.id)).toEqual(before)
        expect(
          (await bare.get(PROTECTED_URL, { headers: { 'x-api-key': created.key } })).status()
        ).toBe(200)
      })

      await test.step('API-AUTH-API-KEYS-004: revoking the key rejects the request that just succeeded', async () => {
        expect(
          (await page.request.post(DELETE_URL, { data: { keyId: created.id } })).status()
        ).toBe(200)
        const gone = await executeQuery('SELECT id FROM auth.api_key WHERE id = $1', [created.id])
        expect(gone.rows).toHaveLength(0)
        expect(
          (await bare.get(PROTECTED_URL, { headers: { 'x-api-key': created.key } })).status()
        ).toBe(401)
      })

      await test.step('API-AUTH-API-KEYS-028: an expired key leaves the same trace, marked expired, and its refused uses are counted', async () => {
        const reporting = await createKey(page, { name: 'Monthly reporting script' })
        const asKey = { 'x-api-key': reporting.key }
        expect((await bare.get(PROTECTED_URL, { headers: asKey })).status()).toBe(200)
        await executeQuery(
          `UPDATE auth.api_key SET expires_at = NOW() - INTERVAL '1 hour' WHERE id = $1`,
          [reporting.id]
        )
        expect((await bare.get(PROTECTED_URL, { headers: asKey })).status()).toBe(401)
        const trace = (await listWithRevoked(page)).revokedApiKeys.find(
          (key) => key.id === reporting.id
        )
        expect(trace).toMatchObject({
          name: 'Monthly reporting script',
          reason: 'expired',
          refusedCount: 1,
        })
      })

      await test.step('API-AUTH-API-KEYS-029: a key that never existed is refused with 401 and records nothing for anybody', async () => {
        const traced = await createKey(page, { name: 'Claude Desktop' })
        expect((await page.request.post(DELETE_URL, { data: { keyId: traced.id } })).status()).toBe(
          200
        )
        const tracesBefore = await tombstoneCount(executeQuery)
        expect(tracesBefore).toBeGreaterThanOrEqual(1)
        const forged = [`${traced.key.slice(0, -4)}zzzz`, 'not-a-key-at-all']
        const answers: number[] = []
        for (const key of forged) {
          answers.push((await bare.get(PROTECTED_URL, { headers: { 'x-api-key': key } })).status())
        }
        expect(answers).toEqual([401, 401])
        expect(await tombstoneCount(executeQuery)).toBe(tracesBefore)
        const trace = (await listWithRevoked(page)).revokedApiKeys.find(
          (key) => key.id === traced.id
        )
        expect(trace?.refusedCount).toBe(0)
      })

      await test.step('API-AUTH-API-KEYS-030: thirty days after a key stopped working its trace is gone and presenting it records nothing, while a younger trace is still listed', async () => {
        const old = await createKey(page, { name: 'Spring survey sync' })
        const recent = await createKey(page, { name: 'Summer survey sync' })
        for (const key of [old, recent]) {
          expect((await page.request.post(DELETE_URL, { data: { keyId: key.id } })).status()).toBe(
            200
          )
        }
        await executeQuery(
          `UPDATE auth.api_key_tombstone SET revoked_at = NOW() - INTERVAL '31 days' WHERE id = $1`,
          [old.id]
        )
        await executeQuery(
          `UPDATE auth.api_key_tombstone SET revoked_at = NOW() - INTERVAL '29 days' WHERE id = $1`,
          [recent.id]
        )
        const refused = await bare.get(PROTECTED_URL, { headers: { 'x-api-key': old.key } })
        const listed = (await listWithRevoked(page)).revokedApiKeys.map((key) => key.id)
        expect(refused.status()).toBe(401)
        expect(listed).not.toContain(old.id)
        const stored = await executeQuery('SELECT id FROM auth.api_key_tombstone WHERE id = $1', [
          old.id,
        ])
        expect(stored.rows).toHaveLength(0)
        expect(listed).toContain(recent.id)
      })

      await test.step('API-AUTH-API-KEYS-026: revoking a key leaves a trace its owner alone lists with includeRevoked, naming the key, when and why it stopped, and no refused use yet', async () => {
        const desktop = await createKey(page, { name: 'Claude Desktop' })
        const beforeRevoke = Date.now()
        expect(
          (await page.request.post(DELETE_URL, { data: { keyId: desktop.id } })).status()
        ).toBe(200)
        const withRevoked = await listWithRevoked(page)
        expect(withRevoked.apiKeys.map((key) => key.id)).not.toContain(desktop.id)
        const trace = withRevoked.revokedApiKeys.find((key) => key.id === desktop.id)
        expect(trace).toMatchObject({
          name: 'Claude Desktop',
          reason: 'revoked',
          refusedCount: 0,
          lastRefusedAt: null,
        })
        expect(new Date(trace?.revokedAt ?? 0).getTime()).toBeGreaterThanOrEqual(
          beforeRevoke - 5000
        )
        expect(JSON.stringify(withRevoked)).not.toContain(desktop.key)
        const plain = (await (await page.request.get(LIST_URL)).json()) as Record<string, unknown>
        expect(plain).not.toHaveProperty('revokedApiKeys')
        expect(JSON.stringify(plain)).not.toContain(desktop.id)
        await signOut()
        await signIn({ email: OTHER.email, password: OTHER.password })
        const marekList = await listWithRevoked(page)
        expect(marekList.revokedApiKeys).toEqual([])
        expect(JSON.stringify(marekList)).not.toContain(desktop.id)
      })

      await test.step('the other user’s key survived the whole workflow', async () => {
        await signOut()
        await signIn({ email: OTHER.email, password: OTHER.password })
        expect(await (await page.request.get(LIST_URL)).text()).toContain(otherKey.id)
      })

      // LAST: the opt-in is withheld and the whole surface must vanish. The
      // re-boot keeps the identical `notes` table, so table identity is
      // unchanged; only `auth.apiKeys` goes away.
      await test.step('API-AUTH-API-KEYS-009: without auth.apiKeys the endpoints answer 404 and no key authenticates', async () => {
        await startServerWithSchema(NOTES_APP_WITHOUT_API_KEYS)
        await signIn({ email: OWNER.email, password: OWNER.password })

        // Positive control: the app and the session both still work, so the
        // 404s below are the plugin being unmounted rather than a broken app
        // or an anonymous caller.
        expect((await page.request.get(PROTECTED_URL)).status()).toBe(200)

        expect((await page.request.post(CREATE_URL, { data: { name: 'Nope' } })).status()).toBe(404)
        expect((await page.request.get(LIST_URL)).status()).toBe(404)

        // AND: a key-shaped credential authenticates nothing.
        const withKey = await (
          await cookielessContext(await originOf(page))
        ).get(PROTECTED_URL, {
          headers: { 'x-api-key': 'sk_a_syntactically_plausible_but_unissued_key_value_000000' },
        })
        expect(withKey.status()).toBe(401)
      })

      // ── Story: API-AUTH-API-KEYS-BAN-REGRESSION ──
      {
        const asOperator = async (): Promise<void> => {
          await signOut()
          await signIn({ email: OPERATOR.email, password: OPERATOR.password })
        }

        const { owner, created, bare, keyedGet } =
          await test.step('API-AUTH-API-KEYS-BAN-REGRESSION: an operator bans an account and its key stops working, an unban restores it, the automation route behaves identically, and a demotion narrows the key without de-authenticating it', async () => {
            await startServerWithSchema(
              {
                ...NOTES_APP,
                tables: [
                  ...NOTES_APP.tables,
                  {
                    name: 'reports',
                    fields: [{ name: 'title', type: 'single-line-text' }],
                    permissions: { read: ['admin'] },
                  },
                ],
                automations: [
                  {
                    name: 'ban-user',
                    trigger: { type: 'webhook', method: 'POST' },
                    actions: [
                      {
                        name: 'banUser',
                        type: 'auth',
                        operator: 'banUser',
                        props: { userId: '{{trigger.data.userId}}' },
                      },
                    ],
                  },
                ],
              },
              { freshDatabase: true, adminBootstrap: OPERATOR }
            )

            const owner = await signUp(OWNER)
            const created = await createKey(page, { name: 'Workflow key' })
            const origin = await originOf(page)
            const bare = await cookielessContext(origin)

            const keyedGet = (path: string): Promise<{ status: () => number }> =>
              bare.get(path, { headers: { 'x-api-key': created.key } })

            // Positive control for the whole workflow: the key works to begin with.
            expect((await keyedGet(PROTECTED_URL)).status()).toBe(200)
            return { owner, created, bare, keyedGet }
          })

        await test.step('API-AUTH-API-KEYS-010: an admin-endpoint ban rejects the key, and leaves the key row in place', async () => {
          await asOperator()
          expect(
            (await page.request.post(BAN_URL, { data: { userId: owner.user.id } })).status()
          ).toBe(200)
          expect(await bannedFlagOf(executeQuery, owner.user.id)).toBe(true)

          expect((await keyedGet(PROTECTED_URL)).status()).toBe(401)

          const surviving = await executeQuery('SELECT id FROM auth.api_key WHERE id = $1', [
            created.id,
          ])
          expect(surviving.rows).toHaveLength(1)
        })

        await test.step('API-AUTH-API-KEYS-014: the banned owner’s key is refused a write as well as a read', async () => {
          const write = await bare.post(PROTECTED_URL, {
            headers: { 'x-api-key': created.key },
            data: { fields: { title: 'Filed during the ban' } },
          })
          expect(write.status()).toBe(401)
          const filed = await executeQuery(
            `SELECT id FROM notes WHERE title = 'Filed during the ban'`
          )
          expect(filed.rows).toHaveLength(0)
        })

        await test.step('API-AUTH-API-KEYS-012: lifting the ban restores the same key', async () => {
          expect(
            (await page.request.post(UNBAN_URL, { data: { userId: owner.user.id } })).status()
          ).toBe(200)
          expect(await bannedFlagOf(executeQuery, owner.user.id)).not.toBe(true)
          expect((await keyedGet(PROTECTED_URL)).status()).toBe(200)
        })

        await test.step('API-AUTH-API-KEYS-011: the auth/banUser automation — which revokes no sessions at all — rejects the key too', async () => {
          expect(
            (
              await request.post('/api/automations/ban-user/webhook', {
                data: { userId: owner.user.id },
              })
            ).status()
          ).toBe(200)
          expect(await bannedFlagOf(executeQuery, owner.user.id)).toBe(true)
          expect((await keyedGet(PROTECTED_URL)).status()).toBe(401)

          // Restore standing so the demotion step below starts from a clean slate
          await asOperator()
          expect(
            (await page.request.post(UNBAN_URL, { data: { userId: owner.user.id } })).status()
          ).toBe(200)
          expect((await keyedGet(PROTECTED_URL)).status()).toBe(200)
        })

        await test.step('API-AUTH-API-KEYS-013: promoting then demoting the owner narrows the key’s reach without de-authenticating it', async () => {
          expect(
            (
              await page.request.post('/api/auth/admin/set-role', {
                data: { userId: owner.user.id, role: 'admin' },
              })
            ).status()
          ).toBe(200)
          expect((await keyedGet('/api/tables/reports/records')).status()).toBe(200)

          await asOperator()
          expect(
            (
              await page.request.post('/api/auth/admin/set-role', {
                data: { userId: owner.user.id, role: 'member' },
              })
            ).status()
          ).toBe(200)

          expect((await keyedGet('/api/tables/reports/records')).status()).toBe(404)
          expect((await keyedGet(PROTECTED_URL)).status()).toBe(200)
        })

        await test.step('API-AUTH-API-KEYS-015: a ban that has run out no longer refuses the key', async () => {
          expect(
            (
              await page.request.post(BAN_URL, {
                data: { userId: owner.user.id, banExpiresIn: 7 * 24 * 60 * 60 },
              })
            ).status()
          ).toBe(200)
          expect((await keyedGet(PROTECTED_URL)).status()).toBe(401)
          await executeQuery(
            `UPDATE auth."user" SET ban_expires = NOW() - INTERVAL '1 hour' WHERE id = $1`,
            [owner.user.id]
          )
          expect((await keyedGet(PROTECTED_URL)).status()).toBe(200)
        })

        await test.step('API-AUTH-API-KEYS-017: an administrator’s key is refused on the account-management endpoints with 404, while her session is admitted', async () => {
          await asOperator()
          // Clear the run-out ban of the previous step, so "not banned" below means something
          expect(
            (await page.request.post(UNBAN_URL, { data: { userId: owner.user.id } })).status()
          ).toBe(200)
          const adminKey = await createKey(page, { name: 'Nightly export' })
          const asKey = { 'x-api-key': adminKey.key }
          expect((await bare.get(PROTECTED_URL, { headers: asKey })).status()).toBe(200)

          const refused = [
            await bare.get('/api/auth/admin/list-users', { headers: asKey }),
            await bare.post('/api/auth/admin/set-role', {
              headers: asKey,
              data: { userId: owner.user.id, role: 'admin' },
            }),
            await bare.post('/api/auth/admin/impersonate-user', {
              headers: asKey,
              data: { userId: owner.user.id },
            }),
            await bare.post(BAN_URL, { headers: asKey, data: { userId: owner.user.id } }),
          ]
          expect(refused.map((response) => response.status())).toEqual([404, 404, 404, 404])

          const role = await executeQuery('SELECT role FROM auth."user" WHERE id = $1', [
            owner.user.id,
          ])
          expect(role.rows).toEqual([{ role: 'member' }])
          expect(await bannedFlagOf(executeQuery, owner.user.id)).not.toBe(true)
          expect((await page.request.get('/api/auth/admin/list-users')).status()).toBe(200)
        })

        await test.step('API-AUTH-API-KEYS-019: an administrator’s key cannot invite anyone, and no account is created', async () => {
          const inviteKey = await createKey(page, { name: 'Onboarding script' })
          const invited = await bare.post('/api/auth/admin/invite-user', {
            headers: { 'x-api-key': inviteKey.key },
            data: { email: 'new.admin@elsewhere.example', name: 'New Admin', role: 'admin' },
          })
          expect(invited.status()).toBe(404)
          const accounts = await executeQuery(
            `SELECT id FROM auth."user" WHERE email = 'new.admin@elsewhere.example'`
          )
          expect(accounts.rows).toHaveLength(0)
        })
      }

      // ── Story: a key cannot change notification preferences or delete the account ──
      {
        const { member, memberKey, adminKey, bare } =
          await test.step('API-AUTH-API-KEYS-020: a key is refused with 404 on a notification preference whoever owns it, and nothing is stored, while the administrator’s session still sets it', async () => {
            await startServerWithSchema(NOTES_APP, {
              freshDatabase: true,
              adminBootstrap: OPERATOR,
              // For -027's refusals at /mcp, which the steps after -021 walk on this boot.
              env: { MCP_ENABLED: 'true' },
            })
            await signOut()
            const member = await signUp(OWNER)
            const memberKey = await createKey(page, { name: 'Notes sync' })
            await signOut()
            await signIn({ email: OPERATOR.email, password: OPERATOR.password })
            const adminKey = await createKey(page, { name: 'Nightly export' })
            const bare = await cookielessContext(await originOf(page))
            for (const key of [memberKey.key, adminKey.key]) {
              const refused = await bare.post('/api/auth/update-user', {
                headers: { 'x-api-key': key },
                data: { notifyWeeklyDigest: false },
              })
              expect(refused.status()).toBe(404)
            }
            const stored = await executeQuery(
              'SELECT notify_weekly_digest FROM auth."user" WHERE email IN ($1, $2)',
              [OWNER.email, OPERATOR.email]
            )
            expect(
              (stored.rows as ReadonlyArray<{ notify_weekly_digest: unknown }>).map((row) =>
                Boolean(row.notify_weekly_digest)
              )
            ).toEqual([true, true])
            const bySession = await page.request.post('/api/auth/update-user', {
              data: { notifyWeeklyDigest: false },
            })
            expect(bySession.status()).toBe(200)
            return { member, memberKey, adminKey, bare }
          })

        await test.step('API-AUTH-API-KEYS-021: a key is refused with 404 on the account deletion request and nothing is stored or mailed for it, while the owner’s session is admitted', async () => {
          expect(adminKey.key.length).toBeGreaterThan(0)
          const askedByKey = await bare.post('/api/auth/delete-user', {
            headers: { 'x-api-key': memberKey.key },
            data: {},
          })
          expect(askedByKey.status()).toBe(404)
          const tokens = await executeQuery(
            `SELECT identifier FROM auth.verification WHERE identifier LIKE 'delete-account-%' AND value = $1`,
            [member.user.id]
          )
          expect(tokens.rows).toHaveLength(0)
          await signOut()
          await signIn({ email: OWNER.email, password: OWNER.password })
          const askedBySession = await page.request.post('/api/auth/delete-user', { data: {} })
          expect(askedBySession.status()).toBe(200)
          const afterSession = await executeQuery(
            `SELECT identifier FROM auth.verification WHERE identifier LIKE 'delete-account-%' AND value = $1`,
            [member.user.id]
          )
          expect(afterSession.rows).toHaveLength(1)
        })

        await test.step('API-AUTH-API-KEYS-027: each request presenting a revoked key is refused with 401 on the records API and at /mcp, and its owner’s trace counts every one and the last one’s time', async () => {
          const desktop = await createKey(page, { name: 'Claude Desktop' })
          const asKey = { 'x-api-key': desktop.key }
          expect((await bare.get(PROTECTED_URL, { headers: asKey })).status()).toBe(200)
          expect(
            (await page.request.post(DELETE_URL, { data: { keyId: desktop.id } })).status()
          ).toBe(200)
          const beforeRefusals = Date.now()
          const refusals = [
            await bare.get(PROTECTED_URL, { headers: asKey }),
            await bare.post(PROTECTED_URL, {
              headers: asKey,
              data: { fields: { title: 'Retry' } },
            }),
            await bare.post('/mcp', {
              headers: buildMcpRequestHeaders('server/discover', {}, asApiKey(desktop.key)),
              data: buildMcpRequestBody(1, 'server/discover', {}),
            }),
          ]
          expect(refusals.map((response) => response.status())).toEqual([401, 401, 401])
          const trace = (await listWithRevoked(page)).revokedApiKeys.find(
            (key) => key.id === desktop.id
          )
          expect(trace?.refusedCount).toBe(3)
          expect(new Date(trace?.lastRefusedAt ?? 0).getTime()).toBeGreaterThanOrEqual(
            beforeRefusals - 5000
          )
        })

        // LAST of this boot: it removes the owner's account.
        await test.step('API-AUTH-API-KEYS-031: removing the account deletes every trace of its keys, and another account’s traces stay', async () => {
          await signOut()
          const marek = await signUp(OTHER)
          const marekKey = await createKey(page, { name: 'Staging sync' })
          await page.request.post(DELETE_URL, { data: { keyId: marekKey.id } })
          await signOut()
          expect(await tombstonesOf(executeQuery, member.user.id)).toBeGreaterThanOrEqual(1)
          expect(await tombstonesOf(executeQuery, marek.user.id)).toBe(1)
          await signIn({ email: OPERATOR.email, password: OPERATOR.password })
          const removed = await page.request.post('/api/auth/admin/remove-user', {
            data: { userId: member.user.id },
          })
          expect(removed.status()).toBe(200)
          expect(await tombstonesOf(executeQuery, member.user.id)).toBe(0)
          expect(await tombstonesOf(executeQuery, marek.user.id)).toBe(1)
        })
      }

      // LAST: a reboot with every account-security door mounted, on a fresh
      // database whose owner's address reaches the test mailbox.
      await test.step('API-AUTH-API-KEYS-025 + API-AUTH-API-KEYS-024: adding a key mails its owner a notice without the key, and the key is refused with 404 on every account-security route', async () => {
        await startServerWithSchema(ACCOUNT_SURFACE_APP, { freshDatabase: true })
        const dana = mailpit.email('dana-regression')
        const account = await signUp({ ...OWNER, email: dana })
        const key = await createKey(page, { name: 'CI deploy pipeline' })
        const notice = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === dana && /new API key/i.test(e.Subject)
        )
        expect(notice.Subject).toBe('A new API key was added to your api-keys-app account')
        expect(notice.Text || notice.HTML).toContain('CI deploy pipeline')
        expect(`${notice.Subject}${notice.Text}${notice.HTML}`).not.toContain(key.key)

        const keyed = await cookielessContext(await originOf(page))
        const asKey = { 'x-api-key': key.key }
        const statuses = [
          await keyed.post('/api/auth/update-user', {
            headers: asKey,
            data: { name: 'Taken Over' },
          }),
          await keyed.post('/api/auth/two-factor/enable', {
            headers: asKey,
            data: { password: OWNER.password },
          }),
          await keyed.post('/api/auth/unlink-account', {
            headers: asKey,
            data: { providerId: 'credential' },
          }),
          await keyed.get('/api/auth/list-sessions', { headers: asKey }),
          await keyed.post('/api/auth/sign-out', { headers: asKey, data: {} }),
        ].map((answer) => answer.status())
        expect(statuses).toEqual([404, 404, 404, 404, 404])
        const twoFactor = await executeQuery('SELECT id FROM auth.two_factor WHERE user_id = $1', [
          account.user.id,
        ])
        expect(twoFactor.rows).toHaveLength(0)
        expect((await keyed.get(PROTECTED_URL, { headers: asKey })).status()).toBe(200)
      })
    }
  )
})
