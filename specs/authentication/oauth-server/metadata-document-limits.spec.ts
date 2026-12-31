/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { INTERNAL_SCHEDULER_HEADERS } from '@/specs/fixtures/automation-alerts'
import {
  startMetadataDocumentHost,
  type MetadataDocumentHost,
} from '@/specs/fixtures/metadata-document-host'
import { generatePkcePair } from '@/specs/fixtures/oauth'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, APIResponse } from '@playwright/test'

/**
 * E2E Tests for the limits on clients identified by a metadata document
 *
 * Source: src/infrastructure/auth/better-auth/plugins/oauth-server.ts
 * Story: docs/user-stories/as-developer/authentication/oauth-server/metadata-document-limits.md
 *
 * A client whose `client_id` is an https URL is fetched before anyone signs in,
 * so these specs play a stranger naming many such URLs and check that a client
 * people already connected keeps working.
 *
 * Callers are told apart by address: every boot declares one proxy
 * (`TRUSTED_PROXY_HOPS=1`) and each stranger request names its address in
 * `X-Forwarded-For`; the person's own requests carry none and count as the
 * connection's address.
 *
 * Nothing waits on a clock. The in-memory document cache is emptied by
 * restarting the server on the same database; the 24-hour age of a stored
 * client is set in the database; the nightly sweep is triggered through its
 * scheduler route.
 *
 * The file stays on the spawned server: the document host's CA is trusted only
 * by a process started with it (`specs/fixtures/metadata-document-host.ts`).
 */

/** The redirect URI the hosted Claude apps send. */
const CLAUDE_HOSTED_CALLBACK = 'https://claude.ai/api/mcp/auth_callback'

/** Where Claude's published document is served. */
const CLAUDE_PATH = '/oauth/mcp-oauth-client-metadata'

/** Claude's published metadata document, its `client_id` moved to where the spec serves it. */
const claudeHostedDocument = (clientId: string) => ({
  client_id: clientId,
  client_name: 'Claude',
  client_uri: 'https://claude.ai',
  redirect_uris: [CLAUDE_HOSTED_CALLBACK],
  grant_types: [
    'authorization_code',
    'refresh_token',
    'urn:ietf:params:oauth:grant-type:jwt-bearer',
  ],
  response_types: ['code'],
  token_endpoint_auth_method: 'none',
})

/** A note-taking client's document, which nobody ends up connecting. */
const notesClientDocument = (clientId: string) => ({
  client_id: clientId,
  client_name: 'Atelier Notes',
  redirect_uris: ['http://127.0.0.1/callback'],
  grant_types: ['authorization_code', 'refresh_token'],
  response_types: ['code'],
  token_endpoint_auth_method: 'none',
})

/** The app people connect Claude to. */
const ATELIER_APP = {
  name: 'atelier-crm',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
}

/** Addresses of three strangers and of a second visitor, as a proxy reports them. */
const STRANGER_A = '203.0.113.7'
const STRANGER_B = '203.0.113.8'
const VISITOR = '198.51.100.4'

/** Client ids on hosts of their own, which the app refuses to fetch (private, unlisted). */
const strangerClientId = (i: number): string => `https://stranger-${String(i)}.test/client`

/**
 * The boot options every criterion shares: MCP on, one declared proxy, the
 * document host reachable, and each stranger host resolving to loopback so the
 * app refuses it at once, without a network lookup.
 */
const bootOptions = (served: MetadataDocumentHost) => {
  const strangers = Array.from({ length: 12 }, (_, i) => `stranger-${String(i + 1)}.test=127.0.0.1`)
  return {
    rateLimitWindowSeconds: 60,
    env: {
      MCP_ENABLED: 'true',
      TRUSTED_PROXY_HOPS: '1',
      ...served.serverEnv,
      SOVRIUM_TEST_RESOLVE_HOST: [served.serverEnv['SOVRIUM_TEST_RESOLVE_HOST'], ...strangers].join(
        ','
      ),
    },
  }
}

/** Open `/authorize` for `clientId` as a caller at `address`, without following redirects. */
async function authorizeFrom(
  request: APIRequestContext,
  clientId: string,
  redirectUri: string,
  address?: string
): Promise<APIResponse> {
  const pkce = await generatePkcePair()
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: 'openid profile offline_access',
    state: 'state-limits-3b90',
    code_challenge: pkce.codeChallenge,
    code_challenge_method: 'S256',
  })
  return request.get(`/api/auth/oauth2/authorize?${params.toString()}`, {
    maxRedirects: 0,
    ...(address === undefined ? {} : { headers: { 'X-Forwarded-For': address } }),
  })
}

/** Trade a refresh token for a new access token, as a public client, from `address`. */
const refreshFrom = (
  request: APIRequestContext,
  clientId: string,
  refreshToken: string,
  address?: string
) =>
  request.post('/api/auth/oauth2/token', {
    form: { grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId },
    ...(address === undefined ? {} : { headers: { 'X-Forwarded-For': address } }),
  })

/** The canonical rate-limit refusal, sent before anything else: no redirect anywhere. */
async function expectRateLimitedBeforeAnyFetch(response: APIResponse): Promise<void> {
  expect(response.status()).toBe(429)
  expect(Number(response.headers()['retry-after'])).toBeGreaterThan(0)
  expect(response.headers()['location']).toBeUndefined()
  expect(((await response.json()) as { readonly code?: string }).code).toBe('RATE_LIMITED')
}

/** How many client rows the app stores for `clientId`. */
async function storedRows(executeQuery: ExecuteQueryFn, clientId: string): Promise<number> {
  const result = await executeQuery(
    'SELECT count(*)::int AS n FROM auth.oauth_client WHERE client_id = $1',
    [clientId]
  )
  return (result.rows[0] as { readonly n: number }).n
}

/**
 * The signed-in person connects Claude: consent, then a code traded for an
 * access token and a refresh token. Answers the refresh token.
 */
async function connectClaude(
  oauthClient: {
    readonly getAuthorizationCodeWithPkce: (input: {
      readonly clientId: string
      readonly redirectUri: string
      readonly scope?: string
      readonly codeChallenge: string
      readonly codeChallengeMethod: 'S256'
    }) => Promise<{ readonly code: string }>
    readonly exchangeCode: (input: {
      readonly clientId: string
      readonly code: string
      readonly redirectUri: string
      readonly codeVerifier: string
    }) => Promise<{ readonly refresh_token?: string }>
  },
  clientId: string
): Promise<string> {
  const pkce = await generatePkcePair()
  const { code } = await oauthClient.getAuthorizationCodeWithPkce({
    clientId,
    redirectUri: CLAUDE_HOSTED_CALLBACK,
    scope: 'openid profile offline_access',
    codeChallenge: pkce.codeChallenge,
    codeChallengeMethod: 'S256',
  })
  const tokens = await oauthClient.exchangeCode({
    clientId,
    code,
    redirectUri: CLAUDE_HOSTED_CALLBACK,
    codeVerifier: pkce.codeVerifier,
  })
  expect(tokens.refresh_token).toBeDefined()
  return String(tokens.refresh_token)
}

/** The new refresh token a granted refresh answers. */
async function expectRefreshGranted(response: APIResponse): Promise<string> {
  expect(response.status(), await response.text()).toBe(200)
  const body = (await response.json()) as { readonly refresh_token?: string }
  expect(body.refresh_token).toBeDefined()
  return String(body.refresh_token)
}

/** The loopback redirect of a client that registers itself, as a desktop client does. */
const REGISTERED_CALLBACK = 'http://127.0.0.1:41300/callback'

/** The client the MCP endpoint itself authenticates as; the engine seeds it at boot. */
const MCP_RESOURCE_SERVER_CLIENT_ID = 'sovrium-mcp-resource-server'

/** Boot options with open registration on: MCP on, one declared proxy. */
const openRegistrationOptions = {
  rateLimitWindowSeconds: 60,
  env: {
    MCP_ENABLED: 'true',
    TRUSTED_PROXY_HOPS: '1',
    SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION: 'true',
  },
}

/** Seven distinct addresses for a flood of registrations, as a proxy reports them. */
const floodAddress = (i: number): string => `192.0.2.${String(10 + i)}`

/** Register a client with no session, from `address`, without asserting the answer. */
const postAnonymousRegistration = (request: APIRequestContext, name: string, address: string) =>
  request.post('/api/auth/oauth2/register', {
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': address },
    data: {
      client_name: name,
      redirect_uris: [REGISTERED_CALLBACK],
      application_type: 'native',
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
    },
  })

/** Register a client with no session, from `address`; answers its `client_id`. */
async function registerAnonymously(
  request: APIRequestContext,
  name: string,
  address: string
): Promise<string> {
  const response = await postAnonymousRegistration(request, name, address)
  expect([200, 201], await response.text()).toContain(response.status())
  return ((await response.json()) as { readonly client_id: string }).client_id
}

/** The signed-in person connects a client that registered itself: consent, then a token. */
async function connectRegisteredClient(
  oauthClient: Parameters<typeof connectClaude>[0],
  clientId: string
): Promise<void> {
  const pkce = await generatePkcePair()
  const { code } = await oauthClient.getAuthorizationCodeWithPkce({
    clientId,
    redirectUri: REGISTERED_CALLBACK,
    scope: 'openid profile offline_access',
    codeChallenge: pkce.codeChallenge,
    codeChallengeMethod: 'S256',
  })
  await oauthClient.exchangeCode({
    clientId,
    code,
    redirectUri: REGISTERED_CALLBACK,
    codeVerifier: pkce.codeVerifier,
  })
}

test.describe('US-AUTH-OAUTH-SERVER-METADATA-DOCUMENT-LIMITS:Strangers cannot crowd out a connected client', () => {
  test(
    'APP-AUTH-OAUTH-SERVER-045: an address that named 10 unknown client ids in a window is refused the 11th before any fetch, another address is not, and a connected client still goes through from the refused address',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
      executeQuery,
    }) => {
      // GIVEN: Claude's document served at an https address, an app with MCP on
      // behind one proxy, and a member signed in
      const served = await startMetadataDocumentHost('claude-client.test', {
        [CLAUDE_PATH]: { document: claudeHostedDocument },
      })
      const claudeId = served.url(CLAUDE_PATH)
      try {
        await startServerWithSchema(ATELIER_APP, bootOptions(served))
        await createAuthenticatedMember({ email: 'margaux@atelier-crm.example' })

        // WHEN: one stranger names ten client ids the app has never seen
        for (let i = 1; i <= 10; i++) {
          const answer = await authorizeFrom(
            request,
            strangerClientId(i),
            CLAUDE_HOSTED_CALLBACK,
            STRANGER_A
          )
          // THEN: each is answered on its merits (an unusable client), not refused for rate
          expect(answer.status(), strangerClientId(i)).toBe(400)
        }

        // AND WHEN: the same stranger names an eleventh, Claude's own document
        const eleventh = await authorizeFrom(request, claudeId, CLAUDE_HOSTED_CALLBACK, STRANGER_A)

        // THEN: it is refused for rate before the app fetches or stores anything
        await expectRateLimitedBeforeAnyFetch(eleventh)
        expect(served.fetches(CLAUDE_PATH)).toBe(0)
        expect(await storedRows(executeQuery, claudeId)).toBe(0)

        // AND WHEN: another address names the same document
        const visitor = await authorizeFrom(request, claudeId, CLAUDE_HOSTED_CALLBACK, VISITOR)

        // THEN: it is not refused, and the document is read once
        expect(visitor.status()).toBe(302)
        expect(served.fetches(CLAUDE_PATH)).toBe(1)

        // AND WHEN: the member connects Claude, and the spent stranger address
        // then names Claude and asks for a refresh
        const refreshToken = await connectClaude(oauthClient, claudeId)
        const again = await authorizeFrom(request, claudeId, CLAUDE_HOSTED_CALLBACK, STRANGER_A)
        const refreshed = await refreshFrom(request, claudeId, refreshToken, STRANGER_A)

        // THEN: a connected client is never held back by a stranger's budget
        expect(again.status()).toBe(302)
        await expectRefreshGranted(refreshed)
      } finally {
        await served.close()
      }
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-046: once 10 unknown client ids on one origin were named in a window, an 11th on that origin is refused from any address, and a connected client on that origin still has its document fetched and its refresh granted',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, oauthClient }) => {
      // GIVEN: Claude connected by a member of an app with MCP on
      const served = await startMetadataDocumentHost('claude-client.test', {
        [CLAUDE_PATH]: { document: claudeHostedDocument },
      })
      const claudeId = served.url(CLAUDE_PATH)
      try {
        await startServerWithSchema(ATELIER_APP, bootOptions(served))
        await createAuthenticatedMember({ email: 'margaux@atelier-crm.example' })
        const refreshToken = await connectClaude(oauthClient, claudeId)

        // AND: the server restarted on the same database, so Claude's document
        // is no longer cached and its next use must fetch it again
        await startServerWithSchema(ATELIER_APP, bootOptions(served))
        const fetchesBefore = served.fetches(CLAUDE_PATH)

        // WHEN: two strangers name eleven unknown client ids on Claude's own
        // origin, six from one address and five from the other
        const answers: number[] = []
        for (let i = 1; i <= 11; i++) {
          const answer = await authorizeFrom(
            request,
            served.url(`/stranger-${String(i)}`),
            CLAUDE_HOSTED_CALLBACK,
            i <= 6 ? STRANGER_A : STRANGER_B
          )
          answers.push(answer.status())
          if (i === 11) await expectRateLimitedBeforeAnyFetch(answer)
        }

        // THEN: the first ten are answered on their merits, and the eleventh is
        // refused for rate without being fetched, though neither address spent its own budget
        expect(answers.slice(0, 10)).toEqual(Array.from({ length: 10 }, () => 400))
        expect(served.fetches('/stranger-11')).toBe(0)

        // AND WHEN: Claude refreshes its connection
        const refreshed = await refreshFrom(request, claudeId, refreshToken, STRANGER_A)

        // THEN: its document is fetched again and the refresh is granted
        await expectRefreshGranted(refreshed)
        expect(served.fetches(CLAUDE_PATH)).toBe(fetchesBefore + 1)
      } finally {
        await served.close()
      }
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-047: when a connected client’s document host stops answering, the stored client keeps refreshing for up to 24 hours after its document was last read, and is refused as invalid_client after that',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
      executeQuery,
    }) => {
      // GIVEN: Claude connected by a member of an app with MCP on
      const served = await startMetadataDocumentHost('claude-client.test', {
        [CLAUDE_PATH]: { document: claudeHostedDocument },
      })
      const claudeId = served.url(CLAUDE_PATH)
      const options = bootOptions(served)
      try {
        await startServerWithSchema(ATELIER_APP, options)
        await createAuthenticatedMember({ email: 'margaux@atelier-crm.example' })
        const refreshToken = await connectClaude(oauthClient, claudeId)

        // AND: the host serving Claude's document stops answering, and the
        // server restarts, so the document has to be fetched again
        await served.close()
        await startServerWithSchema(ATELIER_APP, options)

        // WHEN: Claude refreshes its connection
        const duringOutage = await refreshFrom(request, claudeId, refreshToken)

        // THEN: the stored client stands in, and the refresh is granted
        const nextToken = await expectRefreshGranted(duringOutage)

        // AND WHEN: the document was last read 25 hours ago, and the server restarts
        await executeQuery(
          "UPDATE auth.oauth_client SET updated_at = now() - interval '25 hours' WHERE client_id = $1",
          [claudeId]
        )
        await startServerWithSchema(ATELIER_APP, options)
        const tooOld = await refreshFrom(request, claudeId, nextToken)

        // THEN: the stored client no longer stands in: the refresh is refused as
        // an unusable client, naming no address
        expect(tooOld.status()).toBe(400)
        const body = await tooOld.text()
        expect(JSON.parse(body)).toMatchObject({ error: 'invalid_client' })
        expect(body).not.toMatch(/\b\d{1,3}(?:\.\d{1,3}){3}\b|ECONN\w+/)
      } finally {
        await served.close()
      }
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-048: the expired-row sweep deletes each metadata-document client nobody connected that is older than an hour, keeps a connected, a newer and a registered client, and a deleted client is stored again by its next sign-in attempt',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
      executeQuery,
    }) => {
      // GIVEN: three documents served — Claude's, and two clients nobody connects
      const served = await startMetadataDocumentHost('clients.test', {
        [CLAUDE_PATH]: { document: claudeHostedDocument },
        '/notes/abandoned': { document: notesClientDocument },
        '/notes/recent': { document: notesClientDocument },
      })
      const claudeId = served.url(CLAUDE_PATH)
      const abandonedId = served.url('/notes/abandoned')
      const recentId = served.url('/notes/recent')
      try {
        await startServerWithSchema(ATELIER_APP, bootOptions(served))
        const { client_id: registeredId } = await oauthClient.registerClient({
          clientName: 'Atelier Sync',
          redirectUris: ['http://localhost:33418/callback'],
          applicationType: 'native',
          tokenEndpointAuthMethod: 'none',
        })
        await createAuthenticatedMember({ email: 'margaux@atelier-crm.example' })

        // AND: Claude connected; the abandoned client stored by a sign-in
        // attempt that went no further; all three, and the registered client,
        // stored two hours ago
        await connectClaude(oauthClient, claudeId)
        expect(
          (await authorizeFrom(request, abandonedId, 'http://127.0.0.1:41200/callback')).status()
        ).toBe(302)
        await executeQuery(
          "UPDATE auth.oauth_client SET created_at = now() - interval '2 hours' WHERE client_id IN ($1, $2, $3)",
          [claudeId, abandonedId, registeredId]
        )

        // AND: the recent client stored a moment ago by another attempt
        expect(
          (await authorizeFrom(request, recentId, 'http://127.0.0.1:41201/callback')).status()
        ).toBe(302)

        // WHEN: the scheduler triggers the expired-row sweep
        const swept = await request.post('/api/internal/auth/prune-expired', {
          headers: INTERNAL_SCHEDULER_HEADERS,
        })

        // THEN: it reports the one client it deleted
        expect(swept.status()).toBe(200)
        expect(await swept.json()).toMatchObject({ metadataDocumentClients: 1 })

        // AND: only the abandoned client is gone
        expect(await storedRows(executeQuery, abandonedId)).toBe(0)
        expect(await storedRows(executeQuery, claudeId)).toBe(1)
        expect(await storedRows(executeQuery, recentId)).toBe(1)
        expect(await storedRows(executeQuery, registeredId)).toBe(1)

        // AND WHEN: someone tries to connect the abandoned client again
        const retry = await authorizeFrom(request, abandonedId, 'http://127.0.0.1:41202/callback')

        // THEN: it is stored again, from its document, as if it had never been deleted
        expect(retry.status()).toBe(302)
        expect(await storedRows(executeQuery, abandonedId)).toBe(1)
      } finally {
        await served.close()
      }
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-074: with open registration on, the expired-row sweep deletes each client registered without a signed-in account that nobody connected and that is more than a day old, keeps a connected one, a newer one, one an administrator registered and the MCP server’s own client, and reports how many it deleted',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
      executeQuery,
    }) => {
      // GIVEN: open registration on, so a client may register before anyone signs in
      await startServerWithSchema(ATELIER_APP, openRegistrationOptions)

      // AND: two clients register themselves with no session; Margaux connects one of them
      const abandoned = await registerAnonymously(request, 'Atelier Sync', STRANGER_A)
      const connected = await registerAnonymously(request, 'Atelier Desktop', VISITOR)
      await createAuthenticatedMember({ email: 'margaux@atelier-crm.example' })
      await connectRegisteredClient(oauthClient, connected)

      // AND: an administrator registers one by hand, and nobody connects it
      const byHand = (
        await oauthClient.registerClient({
          clientName: 'Atelier Reporting',
          redirectUris: [REGISTERED_CALLBACK],
          applicationType: 'native',
          tokenEndpointAuthMethod: 'none',
        })
      ).client_id

      // AND: every client the app holds, the MCP server's own included, was stored two days ago
      await executeQuery("UPDATE auth.oauth_client SET created_at = now() - interval '2 days'")

      // AND: one more registers itself a moment ago
      const recent = await registerAnonymously(request, 'Atelier Mobile', STRANGER_B)

      // WHEN: the scheduler triggers the expired-row sweep
      const swept = await request.post('/api/internal/auth/prune-expired', {
        headers: INTERNAL_SCHEDULER_HEADERS,
      })

      // THEN: it reports the one self-registered client it deleted
      expect(swept.status()).toBe(200)
      expect(await swept.json()).toMatchObject({ registeredClients: 1 })

      // AND: only the abandoned self-registered client is gone
      expect(await storedRows(executeQuery, abandoned)).toBe(0)
      expect(await storedRows(executeQuery, connected)).toBe(1)
      expect(await storedRows(executeQuery, recent)).toBe(1)
      expect(await storedRows(executeQuery, byHand)).toBe(1)
      expect(await storedRows(executeQuery, MCP_RESOURCE_SERVER_CLIENT_ID)).toBe(1)
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-075: with open registration on, at most 60 clients register without a signed-in account per window across every address; the 61st is refused 429 before anything is stored, and an administrator still registers',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      request,
      startServerWithSchema,
      oauthClient,
      executeQuery,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: open registration on
      await startServerWithSchema(ATELIER_APP, openRegistrationOptions)

      // WHEN: 60 registrations arrive with no session from six addresses, ten
      // each, every address well under its own limit of 20
      for (let i = 0; i < 60; i++) {
        await registerAnonymously(request, `Flood client ${String(i)}`, floodAddress(i % 6))
      }

      // THEN: a 61st, from an address that registered nothing yet, is refused
      // before anything is stored
      const refused = await postAnonymousRegistration(request, 'Flood client 61', floodAddress(6))
      await expectRateLimitedBeforeAnyFetch(refused)
      const stored = await executeQuery(
        "SELECT count(*)::int AS n FROM auth.oauth_client WHERE name = 'Flood client 61'"
      )
      expect((stored.rows[0] as { readonly n: number }).n).toBe(0)

      // AND: an administrator registering a client by hand is not counted against it
      await createAuthenticatedAdmin()
      const byHand = await oauthClient.registerClient({
        clientName: 'Atelier Reporting',
        redirectUris: [REGISTERED_CALLBACK],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })
      expect(byHand.client_id).toBeTruthy()
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-077: with open registration on, a registration the server refuses as malformed does not spend the 60 anonymous registrations of the window; after 60 malformed requests a well-formed one still registers its client',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: open registration on
      await startServerWithSchema(ATELIER_APP, openRegistrationOptions)

      // WHEN: 60 registrations with no session arrive from six addresses, ten
      // each, every address under its own limit of 20, each naming a redirect
      // address no client may use
      for (let i = 0; i < 60; i++) {
        const junk = await request.post('/api/auth/oauth2/register', {
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': floodAddress(i % 6) },
          data: {
            client_name: `Malformed client ${String(i)}`,
            redirect_uris: ['javascript:alert(document.domain)'],
            application_type: 'native',
            token_endpoint_auth_method: 'none',
            grant_types: ['authorization_code'],
          },
        })
        // Each is refused as malformed, so none of them created a client
        expect(junk.status(), await junk.text()).toBe(400)
      }
      const malformed = await executeQuery(
        "SELECT count(*)::int AS n FROM auth.oauth_client WHERE name LIKE 'Malformed client %'"
      )
      expect((malformed.rows[0] as { readonly n: number }).n).toBe(0)

      // THEN: a well-formed registration from an address that sent nothing yet
      // is accepted and its client is stored
      const accepted = await postAnonymousRegistration(request, 'Atelier Desktop', floodAddress(6))
      expect([200, 201], await accepted.text()).toContain(accepted.status())
      const stored = await executeQuery(
        "SELECT count(*)::int AS n FROM auth.oauth_client WHERE name = 'Atelier Desktop'"
      )
      expect((stored.rows[0] as { readonly n: number }).n).toBe(1)
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-METADATA-LIMITS-REGRESSION:a stranger floods the sign-in endpoints of an app people connected Claude to, and Claude keeps working through an outage and the nightly sweep',
    { tag: ['@regression', '@domain:auth'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      oauthClient,
      executeQuery,
    }) => {
      const served = await startMetadataDocumentHost('claude-client.test', {
        [CLAUDE_PATH]: { document: claudeHostedDocument },
        '/notes/abandoned': { document: notesClientDocument },
      })
      const claudeId = served.url(CLAUDE_PATH)
      const options = bootOptions(served)
      try {
        await startServerWithSchema(ATELIER_APP, options)
        await createAuthenticatedMember({ email: 'margaux@atelier-crm.example' })

        await test.step('APP-AUTH-OAUTH-SERVER-045: a stranger spends her own budget and nobody else’s', async () => {
          for (let i = 1; i <= 10; i++) {
            const answer = await authorizeFrom(
              request,
              strangerClientId(i),
              CLAUDE_HOSTED_CALLBACK,
              STRANGER_A
            )
            expect(answer.status()).toBe(400)
          }
          await expectRateLimitedBeforeAnyFetch(
            await authorizeFrom(request, claudeId, CLAUDE_HOSTED_CALLBACK, STRANGER_A)
          )
          expect(served.fetches(CLAUDE_PATH)).toBe(0)
          expect(
            (await authorizeFrom(request, claudeId, CLAUDE_HOSTED_CALLBACK, VISITOR)).status()
          ).toBe(302)
        })

        const refreshToken = await connectClaude(oauthClient, claudeId)

        await test.step('APP-AUTH-OAUTH-SERVER-048: the sweep deletes the client nobody connected', async () => {
          expect(
            (
              await authorizeFrom(
                request,
                served.url('/notes/abandoned'),
                'http://127.0.0.1:41200/callback'
              )
            ).status()
          ).toBe(302)
          await executeQuery(
            "UPDATE auth.oauth_client SET created_at = now() - interval '2 hours' WHERE client_discovery_id = 'cimd'"
          )
          const swept = await request.post('/api/internal/auth/prune-expired', {
            headers: INTERNAL_SCHEDULER_HEADERS,
          })
          expect(await swept.json()).toMatchObject({ metadataDocumentClients: 1 })
          expect(await storedRows(executeQuery, served.url('/notes/abandoned'))).toBe(0)
          expect(await storedRows(executeQuery, claudeId)).toBe(1)
        })

        await test.step('APP-AUTH-OAUTH-SERVER-046: strangers on Claude’s origin cannot spend its refresh', async () => {
          await startServerWithSchema(ATELIER_APP, options)
          for (let i = 1; i <= 10; i++) {
            const answer = await authorizeFrom(
              request,
              served.url(`/stranger-${String(i)}`),
              CLAUDE_HOSTED_CALLBACK,
              i <= 6 ? STRANGER_A : STRANGER_B
            )
            expect(answer.status()).toBe(400)
          }
          await expectRateLimitedBeforeAnyFetch(
            await authorizeFrom(
              request,
              served.url('/stranger-11'),
              CLAUDE_HOSTED_CALLBACK,
              STRANGER_B
            )
          )
        })

        const afterFlood = await expectRefreshGranted(
          await refreshFrom(request, claudeId, refreshToken, STRANGER_A)
        )

        await test.step('APP-AUTH-OAUTH-SERVER-047: Claude keeps refreshing through an outage of its host, for a day', async () => {
          await served.close()
          await startServerWithSchema(ATELIER_APP, options)
          const duringOutage = await expectRefreshGranted(
            await refreshFrom(request, claudeId, afterFlood)
          )
          await executeQuery(
            "UPDATE auth.oauth_client SET updated_at = now() - interval '25 hours' WHERE client_id = $1",
            [claudeId]
          )
          await startServerWithSchema(ATELIER_APP, options)
          const tooOld = await refreshFrom(request, claudeId, duringOutage)
          expect(tooOld.status()).toBe(400)
        })

        await test.step('APP-AUTH-OAUTH-SERVER-074: with open registration, the sweep deletes a day-old anonymous client nobody connected and keeps every other', async () => {
          await startServerWithSchema(ATELIER_APP, {
            ...openRegistrationOptions,
            freshDatabase: true,
          })
          const abandoned = await registerAnonymously(request, 'Atelier Sync', STRANGER_A)
          const connected = await registerAnonymously(request, 'Atelier Desktop', VISITOR)
          await createAuthenticatedMember({ email: 'margaux@atelier-crm.example' })
          await connectRegisteredClient(oauthClient, connected)
          const byHand = (
            await oauthClient.registerClient({
              clientName: 'Atelier Reporting',
              redirectUris: [REGISTERED_CALLBACK],
              applicationType: 'native',
              tokenEndpointAuthMethod: 'none',
            })
          ).client_id
          await executeQuery("UPDATE auth.oauth_client SET created_at = now() - interval '2 days'")
          const recent = await registerAnonymously(request, 'Atelier Mobile', STRANGER_B)
          const swept = await request.post('/api/internal/auth/prune-expired', {
            headers: INTERNAL_SCHEDULER_HEADERS,
          })
          expect(await swept.json()).toMatchObject({ registeredClients: 1 })
          expect(await storedRows(executeQuery, abandoned)).toBe(0)
          expect(await storedRows(executeQuery, connected)).toBe(1)
          expect(await storedRows(executeQuery, recent)).toBe(1)
          expect(await storedRows(executeQuery, byHand)).toBe(1)
          expect(await storedRows(executeQuery, MCP_RESOURCE_SERVER_CLIENT_ID)).toBe(1)
        })

        await test.step('APP-AUTH-OAUTH-SERVER-077: 60 malformed anonymous registrations leave the server budget whole, and a well-formed one still registers', async () => {
          // A restart starts a new window, as -077's own boot does.
          await startServerWithSchema(ATELIER_APP, {
            ...openRegistrationOptions,
            freshDatabase: true,
          })
          for (let i = 0; i < 60; i++) {
            const junk = await request.post('/api/auth/oauth2/register', {
              headers: {
                'Content-Type': 'application/json',
                'X-Forwarded-For': floodAddress(i % 6),
              },
              data: {
                client_name: `Malformed client ${String(i)}`,
                redirect_uris: ['javascript:alert(document.domain)'],
                application_type: 'native',
                token_endpoint_auth_method: 'none',
                grant_types: ['authorization_code'],
              },
            })
            expect(junk.status(), await junk.text()).toBe(400)
          }
          const malformed = await executeQuery(
            "SELECT count(*)::int AS n FROM auth.oauth_client WHERE name LIKE 'Malformed client %'"
          )
          expect((malformed.rows[0] as { readonly n: number }).n).toBe(0)
          const accepted = await postAnonymousRegistration(
            request,
            'Atelier Desktop',
            floodAddress(6)
          )
          expect([200, 201], await accepted.text()).toContain(accepted.status())
          const stored = await executeQuery(
            "SELECT count(*)::int AS n FROM auth.oauth_client WHERE name = 'Atelier Desktop'"
          )
          expect((stored.rows[0] as { readonly n: number }).n).toBe(1)
        })

        await test.step('APP-AUTH-OAUTH-SERVER-075: the 61st anonymous registration in a window is refused from any address, and an administrator still registers', async () => {
          // A restart starts a new window, as -075's own boot does.
          await startServerWithSchema(ATELIER_APP, {
            ...openRegistrationOptions,
            freshDatabase: true,
          })
          for (let i = 0; i < 60; i++) {
            await registerAnonymously(request, `Flood client ${String(i)}`, floodAddress(i % 6))
          }
          await expectRateLimitedBeforeAnyFetch(
            await postAnonymousRegistration(request, 'Flood client 61', floodAddress(6))
          )
          const stored = await executeQuery(
            "SELECT count(*)::int AS n FROM auth.oauth_client WHERE name = 'Flood client 61'"
          )
          expect((stored.rows[0] as { readonly n: number }).n).toBe(0)
          await createAuthenticatedAdmin()
          const byHand = await oauthClient.registerClient({
            clientName: 'Atelier Reporting',
            redirectUris: [REGISTERED_CALLBACK],
            applicationType: 'native',
            tokenEndpointAuthMethod: 'none',
          })
          expect(byHand.client_id).toBeTruthy()
        })
      } finally {
        await served.close()
      }
    }
  )
})
