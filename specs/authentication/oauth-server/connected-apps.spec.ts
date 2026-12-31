/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { connectedAppsResponseSchema } from '@/domain/models/api/auth/connected-apps'
import { test, expect } from '@/specs/fixtures'
import {
  buildMcpRequestBody,
  buildMcpRequestHeaders,
  discoverMcpResourceIdentifier,
} from '@/specs/fixtures/mcp'
import { startMetadataDocumentHost } from '@/specs/fixtures/metadata-document-host'
import { generatePkcePair, type OAuthTestHelper } from '@/specs/fixtures/oauth'
import { expectRefusedNaming } from '@/specs/helpers/unknown-name'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, APIResponse, Page } from '@playwright/test'

/**
 * E2E Tests for the connected apps page and the account API behind it
 *
 * Source: src/presentation/api/auth/ (the engine page beside `/oauth/consent`)
 * Story: docs/user-stories/as-developer/authentication/oauth-server/connected-apps.md
 * Wire contract: src/domain/models/api/auth/connected-apps/connected-apps.ts
 *
 * A person connects a client on the consent screen; `/oauth/connected-apps`
 * lists what she connected and ends a connection for real. The client is
 * played by a context that carries no cookie, as an MCP client carries none, so
 * no session of hers can stand in for the grant it holds.
 *
 * The file stays on the spawned server: a client identified by a metadata
 * document is fetched over HTTPS from a host whose CA the server must trust at
 * process start (`specs/fixtures/metadata-document-host.ts`).
 */

const CONNECTED_APPS = '/oauth/connected-apps'

/** The loopback callback a registered native client listens on; `page.route` answers it. */
const LOOPBACK_CALLBACK = 'http://localhost:33418/callback'

/** The redirect URI the hosted Claude apps send. */
const CLAUDE_HOSTED_CALLBACK = 'https://claude.ai/api/mcp/auth_callback'

/** Claude's published metadata document, its `client_id` moved to where the spec serves it. */
const claudeHostedDocument = (clientId: string) => ({
  client_id: clientId,
  client_name: 'Claude',
  client_uri: 'https://claude.ai',
  redirect_uris: [CLAUDE_HOSTED_CALLBACK],
  grant_types: ['authorization_code', 'refresh_token'],
  response_types: ['code'],
  token_endpoint_auth_method: 'none',
})

/**
 * An atelier's quote desk: deals its members work on, and payroll, which only
 * administrators use. No key in the config speaks of AI, so a member's
 * connection reaches deals and nothing else.
 */
/** How many OAuth clients are stored, or how many under `clientId`. */
const storedClientCount = async (executeQuery: ExecuteQueryFn, clientId?: string) => {
  const result =
    clientId === undefined
      ? await executeQuery('SELECT count(*)::int AS n FROM auth.oauth_client')
      : await executeQuery(
          'SELECT count(*)::int AS n FROM auth.oauth_client WHERE client_id = $1',
          [clientId]
        )
  return (result.rows[0] as { readonly n: number }).n
}

/** Open `/authorize` for `clientId` without following redirects (-072). */
const openAuthorize = async (request: APIRequestContext, clientId: string, redirectUri: string) => {
  const pkce = await generatePkcePair()
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: 'openid profile',
    state: 'state-named-client',
    code_challenge: pkce.codeChallenge,
    code_challenge_method: 'S256',
  })
  return request.get(`/api/auth/oauth2/authorize?${params.toString()}`, { maxRedirects: 0 })
}

/** Claude's own document under another client name (-072). */
const documentNamed = (name: string) => (clientId: string) => ({
  ...claudeHostedDocument(clientId),
  client_name: name,
})

const ATELIER_APP = {
  name: 'atelier',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'deals',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin', 'member'],
      },
    },
    {
      id: 2,
      name: 'payroll',
      fields: [{ id: 1, name: 'employee', type: 'single-line-text' as const }],
      permissions: { read: ['admin'], create: ['admin'] },
    },
  ],
}

const MCP_ON = { MCP_ENABLED: 'true' }

/**
 * A bakery's back office (-079): members read and write orders, may file a
 * receipt without reading the receipts, and may start the "send-weekly-digest"
 * automation; only administrators touch the price list or start
 * "purge-archive". No key in the config speaks of AI.
 */
const BAKERY_APP = {
  name: 'fournil',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [{ id: 1, name: 'customer', type: 'single-line-text' as const }],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
      },
    },
    {
      id: 2,
      name: 'receipts',
      fields: [{ id: 1, name: 'reference', type: 'single-line-text' as const }],
      permissions: { read: ['admin'], create: ['admin', 'member'] },
    },
    {
      id: 3,
      name: 'prices',
      fields: [{ id: 1, name: 'product', type: 'single-line-text' as const }],
      permissions: { read: ['admin'], update: ['admin'] },
    },
  ],
  automations: [
    {
      name: 'send-weekly-digest',
      trigger: { type: 'manual' as const, requiredRole: 'member' },
      permissions: { trigger: ['admin', 'member'] },
      actions: [
        {
          name: 'remember_digest',
          type: 'state' as const,
          operator: 'set' as const,
          props: { key: 'digest_sent', value: 'true' },
        },
      ],
    },
    {
      name: 'purge-archive',
      trigger: { type: 'manual' as const },
      permissions: { trigger: ['admin'] },
      actions: [
        {
          name: 'remember_purge',
          type: 'state' as const,
          operator: 'set' as const,
          props: { key: 'archive_purged', value: 'true' },
        },
      ],
    },
  ],
}

/** What a connected client keeps: its id, the resource it asked for, and its two tokens. */
interface Connector {
  readonly clientId: string
  /** The resource the grant was asked for: none when the client asked for its identity only. */
  readonly resource: string | undefined
  readonly accessToken: string
  readonly refreshToken: string
}

/** Register a native client, as an administrator does for a desktop client. */
const registerNativeClient = async (oauthClient: OAuthTestHelper, name: string) =>
  (
    await oauthClient.registerClient({
      clientName: name,
      redirectUris: [LOOPBACK_CALLBACK],
      applicationType: 'native',
      tokenEndpointAuthMethod: 'none',
      grantTypes: ['authorization_code', 'refresh_token'],
    })
  ).client_id

/**
 * Connect `clientId` for the person signed in on `request`: authorize with
 * PKCE asking `offline_access` for the MCP resource, consent (read and change
 * unless `access: 'read'`), exchange. With `resource: 'none'` the
 * client asks for its identity only, as it must on an instance that serves no
 * AI tool over HTTP: there the MCP resource is refused.
 */
const connect = async (
  oauthClient: OAuthTestHelper,
  request: APIRequestContext,
  clientId: string,
  {
    access = 'full',
    resource: target = 'mcp',
  }: { readonly access?: 'read' | 'full'; readonly resource?: 'mcp' | 'none' } = {}
): Promise<Connector> => {
  const pkce = await generatePkcePair()
  const resource = target === 'mcp' ? await discoverMcpResourceIdentifier(request) : undefined
  const { code } = await oauthClient.getAuthorizationCodeWithPkce({
    clientId,
    redirectUri: LOOPBACK_CALLBACK,
    scope: 'openid offline_access',
    codeChallenge: pkce.codeChallenge,
    codeChallengeMethod: 'S256',
    resource,
    access,
  })
  const tokens = await oauthClient.exchangeCode({
    clientId,
    code,
    redirectUri: LOOPBACK_CALLBACK,
    codeVerifier: pkce.codeVerifier,
    resource,
  })
  expect(tokens.refresh_token, 'offline_access grants a refresh token').toBeTruthy()
  return {
    clientId,
    resource,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token!,
  }
}

/** Trade the connector's refresh token for a new access token, as a public client. */
const refresh = (client: APIRequestContext, connector: Connector) =>
  client.post('/api/auth/oauth2/token', {
    form: {
      grant_type: 'refresh_token',
      refresh_token: connector.refreshToken,
      client_id: connector.clientId,
      ...(connector.resource === undefined ? {} : { resource: connector.resource }),
    },
  })

/** The `error` an OAuth error answer names. */
const oauthErrorOf = async (response: APIResponse): Promise<unknown> =>
  ((await response.json().catch(() => ({}))) as { readonly error?: unknown }).error

/** Call the deals tool with `token`. */
const listDeals = (client: APIRequestContext, token: string, id: number) => {
  const params = { name: 'atelier_deals_list', arguments: {} }
  return client.post('/mcp', {
    headers: buildMcpRequestHeaders('tools/call', params, token),
    data: buildMcpRequestBody(id, 'tools/call', params),
  })
}

/** Ask the claims endpoint for the profile `token` names, as a client does. */
const claimsFor = (client: APIRequestContext, token: string) =>
  client.get('/api/auth/oauth2/userinfo', { headers: { Authorization: `Bearer ${token}` } })

/**
 * Ask the claims endpoint for a profile with `tokens` posted as repeated
 * `access_token` form fields, in that order, and no `Authorization` header.
 */
const claimsByForm = (client: APIRequestContext, tokens: readonly string[]) =>
  client.post('/api/auth/oauth2/userinfo', {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    data: Buffer.from(tokens.map((token) => `access_token=${encodeURIComponent(token)}`).join('&')),
  })

/** A code obtained and not yet redeemed: what a client holds between the redirect and its token request. */
interface PendingCode {
  readonly clientId: string
  readonly resource: string
  readonly code: string
  readonly codeVerifier: string
}

/** Have the person signed in on `request` authorize `clientId`, and keep the code unredeemed. */
const obtainCode = async (
  oauthClient: OAuthTestHelper,
  request: APIRequestContext,
  clientId: string
): Promise<PendingCode> => {
  const pkce = await generatePkcePair()
  const resource = await discoverMcpResourceIdentifier(request)
  const { code } = await oauthClient.getAuthorizationCodeWithPkce({
    clientId,
    redirectUri: LOOPBACK_CALLBACK,
    scope: 'openid offline_access',
    codeChallenge: pkce.codeChallenge,
    codeChallengeMethod: 'S256',
    resource,
  })
  return { clientId, resource, code, codeVerifier: pkce.codeVerifier }
}

/** Redeem `pending` at the token endpoint as a public client, answering the raw response. */
const redeem = (client: APIRequestContext, pending: PendingCode) =>
  client.post('/api/auth/oauth2/token', {
    form: {
      grant_type: 'authorization_code',
      code: pending.code,
      redirect_uri: LOOPBACK_CALLBACK,
      client_id: pending.clientId,
      code_verifier: pending.codeVerifier,
      resource: pending.resource,
    },
  })

/** Introspect `token` as a resource server holding its own client credentials. */
const introspectFor = (
  oauthClient: OAuthTestHelper,
  server: { readonly client_id: string; readonly client_secret?: string },
  token: string
) =>
  oauthClient.introspectToken({
    token,
    clientId: server.client_id,
    clientSecret: server.client_secret!,
  })

/** A client that keeps its own secret, as a web app's backend does. */
interface ConfidentialClient {
  readonly client_id: string
  readonly client_secret?: string
}

/**
 * Introspect `token` as `server` with its own client credentials, naming the
 * token's kind, and answer the decoded body.
 */
const introspectAs = async (
  client: APIRequestContext,
  server: ConfidentialClient,
  token: string,
  hint: 'access_token' | 'refresh_token'
): Promise<unknown> => {
  const response = await client.post('/api/auth/oauth2/introspect', {
    form: {
      token,
      token_type_hint: hint,
      client_id: server.client_id,
      client_secret: server.client_secret!,
    },
  })
  expect(response.status(), await response.text()).toBe(200)
  return response.json()
}

/**
 * Remove the consent `clientId` holds, and none of its tokens: the state an
 * ending that stopped part way leaves (consents are deleted first). Done in
 * the database, since the sign-in library's own `delete-consent` endpoint,
 * which would leave exactly this state, answers 404.
 */
const removeConsentLeavingTokens = async (
  executeQuery: ExecuteQueryFn,
  clientId: string
): Promise<void> => {
  const removed = await executeQuery(
    'DELETE FROM auth.oauth_consent WHERE client_id = $1 RETURNING id',
    [clientId]
  )
  expect(removed.rows, 'the person held a consent for the client').toHaveLength(1)
}

/** The caller's connections, decoded against the wire contract. */
const connectionsOf = async (request: APIRequestContext) => {
  const response = await request.get('/api/account/connected-apps')
  expect(response.status(), await response.text()).toBe(200)
  return decodeOrThrow(connectedAppsResponseSchema)(await response.json()).connections
}

/** The row the connected apps page draws for the client named `name`. */
const rowOf = (page: Page, name: string) =>
  page.getByTestId('connected-app').filter({ hasText: name })

/** Disconnect the client named `name` on the page, confirming the question it asks. */
const disconnectOnPage = async (page: Page, name: string): Promise<void> => {
  await rowOf(page, name).getByRole('button', { name: 'Disconnect' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Disconnect' }).click()
}

/** The authorize link a client opens in the browser. */
const authorizeLink = (input: {
  readonly clientId: string
  readonly redirectUri: string
  readonly codeChallenge: string
  readonly resource?: string
}): string =>
  `/api/auth/oauth2/authorize?${new URLSearchParams({
    response_type: 'code',
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    scope: 'openid offline_access',
    state: 'connected-apps-state',
    code_challenge: input.codeChallenge,
    code_challenge_method: 'S256',
    ...(input.resource === undefined ? {} : { resource: input.resource }),
  }).toString()}`

/** -091: a client recorded or changed with a name the route does not know is not stored; its scope is the one given. */
const expectUnknownNameRecordsNoClient = async (request: APIRequestContext): Promise<void> => {
  const record = (metadata: object) =>
    request.post('/api/auth/oauth2/create-client', {
      data: {
        client_name: 'Atelier Badge',
        redirect_uris: ['https://badge.atelier-crm.example/callback'],
        ...metadata,
      },
    })
  const namesRecorded = async () => {
    const listed = await request.get('/api/auth/oauth2/get-clients')
    expect(listed.status()).toBe(200)
    const clients = ((await listed.json()) ?? []) as readonly { client_name: string }[]
    return clients.map((client) => client.client_name)
  }

  // WHEN: she records a client that may only say who a person is, under a name the route does not know
  for (const [name, metadata] of [
    ['scopes', { scopes: 'openid' }],
    ['allowed_scopes', { scope: 'openid', allowed_scopes: ['openid'] }],
  ] as const) {
    // THEN: 400 naming it, and no client is stored
    await expectRefusedNaming(await record(metadata), name)
    expect(await namesRecorded()).toEqual([])
  }

  // WHEN: she records it under the name the route has, with what else a client says of itself
  const recorded = await record({
    scope: 'openid profile',
    contacts: ['it@atelier-crm.example'],
    software_id: 'atelier-badge',
  })

  // THEN: the client may ask for those scopes
  expect(recorded.status(), await recorded.text()).toBe(201)
  const client = (await recorded.json()) as {
    readonly client_id: string
    readonly scope: string
  }
  expect(client.scope).toBe('openid profile')
  expect(await namesRecorded()).toEqual(['Atelier Badge'])

  // WHEN: she narrows it, the scope under a name or in a place the route does not know
  const change = (body: object) =>
    request.post('/api/auth/oauth2/update-client', {
      data: { client_id: client.client_id, ...body },
    })
  const scopeNow = async () => {
    const read = await request.get(
      `/api/auth/oauth2/get-client?client_id=${encodeURIComponent(client.client_id)}`
    )
    expect(read.status()).toBe(200)
    return ((await read.json()) as { readonly scope: string }).scope
  }
  for (const [name, body] of [
    ['scopes', { update: { scopes: 'openid' } }],
    ['scope', { update: { client_name: 'Atelier Badge 2' }, scope: 'openid' }],
  ] as const) {
    // THEN: 400 naming it, and the client keeps its scope
    await expectRefusedNaming(await change(body), name)
    expect(await scopeNow()).toBe('openid profile')
  }

  // WHEN: she narrows it under the name the route has
  // THEN: the client may ask for that scope only
  expect((await change({ update: { scope: 'openid' } })).status()).toBe(200)
  expect(await scopeNow()).toBe('openid')
}

test.describe('US-AUTH-OAUTH-SERVER-CONNECTED-APPS: See and disconnect the AI clients connected to my account', () => {
  test(
    'APP-AUTH-OAUTH-SERVER-052: a person who connected a registered client sees it on the connected apps page with its name, its unverified redirect origin, when she connected it, when it last obtained access, her role and the tables her account reaches through the tools',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedMember, oauthClient }) => {
      // GIVEN: the atelier's quote desk with MCP on and no AI-specific key, and
      // Margaux, a member, who connected the client "Atelier Sync" to her account
      await startServerWithSchema(ATELIER_APP, { env: MCP_ON })
      const clientId = await registerNativeClient(oauthClient, 'Atelier Sync')
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      await connect(oauthClient, request, clientId)

      // WHEN: she opens the connected apps page
      await page.goto(CONNECTED_APPS)

      // THEN: one connection is listed, the one she made
      await expect(page.getByTestId('connected-app')).toHaveCount(1)
      const row = rowOf(page, 'Atelier Sync')

      // AND: it says who vouches for it as the consent screen does: the
      // redirect origin it registered, which nobody checked
      await expect(row).toContainText('localhost:33418')
      await expect(row).toContainText('Unverified')

      // AND: what it may do: her role, and the tables her account reaches
      // through the tools, deals and not payroll
      await expect(row).toContainText('member')
      await expect(row.getByTestId('connected-app-tables').getByRole('listitem')).toHaveText([
        'deals',
      ])

      // AND: the page and the account API agree on when she connected it and
      // when it last obtained access, and both are today
      const [connection] = await connectionsOf(request)
      expect(connection).toMatchObject({
        name: 'Atelier Sync',
        identifiedBy: null,
        redirectOrigin: 'http://localhost:33418',
        role: 'member',
        tables: ['deals'],
      })
      const today = new Date().toISOString().slice(0, 10)
      expect(connection!.connectedAt.slice(0, 10)).toBe(today)
      expect(connection!.lastActiveAt?.slice(0, 10)).toBe(today)
      await expect(row.getByTestId('connected-app-connected-at')).toHaveAttribute(
        'datetime',
        connection!.connectedAt
      )
      await expect(row.getByTestId('connected-app-last-active')).toHaveAttribute(
        'datetime',
        connection!.lastActiveAt!
      )
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-053: a client identified by its metadata document is listed as identified by the host of its client id, never as verified',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedMember, oauthClient }) => {
      // GIVEN: Claude's published document, served at an https address, and
      // the quote desk with MCP on, which trusts that host's certificate
      const path = '/oauth/mcp-oauth-client-metadata'
      const served = await startMetadataDocumentHost('claude-client.test', {
        [path]: { document: claudeHostedDocument },
      })
      const clientId = served.url(path)
      try {
        await startServerWithSchema(ATELIER_APP, { env: { ...MCP_ON, ...served.serverEnv } })
        await createAuthenticatedMember({ email: 'bastien@atelier-nord.example' })
        await page.route('https://claude.ai/**', (route) =>
          route.fulfill({ status: 200, contentType: 'text/html', body: '<p>callback</p>' })
        )
        const pkce = await generatePkcePair()
        const resource = await discoverMcpResourceIdentifier(request)

        // AND: Bastien connected Claude through the consent screen
        await page.goto(
          authorizeLink({
            clientId,
            redirectUri: CLAUDE_HOSTED_CALLBACK,
            codeChallenge: pkce.codeChallenge,
            resource,
          })
        )
        await page.locator('#oauth-consent-allow').click()
        await page.waitForURL((url) => url.href.startsWith(CLAUDE_HOSTED_CALLBACK))
        await oauthClient.exchangeCode({
          clientId,
          code: new URL(page.url()).searchParams.get('code') ?? '',
          redirectUri: CLAUDE_HOSTED_CALLBACK,
          codeVerifier: pkce.codeVerifier,
          resource,
        })

        // WHEN: he opens the connected apps page
        await page.goto(CONNECTED_APPS)

        // THEN: Claude is listed as identified by the host that serves its
        // document, and nothing on the row calls it verified
        const row = rowOf(page, 'Claude')
        await expect(row).toContainText('Identified by claude-client.test')
        await expect(row).not.toContainText(/verified/i)

        // AND: the account API says the same, with no redirect origin (the
        // host of the client id, its port included, as the consent screen says it)
        const [connection] = await connectionsOf(request)
        expect(connection).toMatchObject({
          name: 'Claude',
          identifiedBy: new URL(clientId).host,
          redirectOrigin: null,
        })
      } finally {
        await served.close()
      }
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-054: the account API answers the caller own connections only, an empty list to a person who connected nothing, and 401 to a caller with no session',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      request,
      playwright,
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
    }) => {
      // GIVEN: two clients; Margaux connected "Atelier Sync", Bastien connected
      // "Devis Express", and Chloé connected nothing
      const server = await startServerWithSchema(ATELIER_APP, { env: MCP_ON })
      const syncId = await registerNativeClient(oauthClient, 'Atelier Sync')
      const devisId = await registerNativeClient(oauthClient, 'Devis Express')
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      await connect(oauthClient, request, syncId)
      await createAuthenticatedMember({ email: 'bastien@atelier-nord.example' })
      await connect(oauthClient, request, devisId)

      // WHEN: Bastien reads his connections
      const bastiens = await connectionsOf(request)

      // THEN: he gets his own connection and not Margaux's
      expect(bastiens.map((connection) => connection.name)).toEqual(['Devis Express'])

      // WHEN: Chloé, who connected nothing, reads hers
      await createAuthenticatedMember({ email: 'chloe@atelier-nord.example' })

      // THEN: she gets an empty list
      expect(await connectionsOf(request)).toEqual([])

      // AND: a caller with no session gets 401 and no connection
      const anonymous = await playwright.request.newContext({ baseURL: server.url })
      try {
        const refused = await anonymous.get('/api/account/connected-apps')
        expect(refused.status()).toBe(401)
        expect(await refused.text()).not.toContain('Atelier Sync')
      } finally {
        await anonymous.dispose()
      }
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-055: disconnecting a client on the page removes it from the list, refuses its refresh grant and its unexpired access token, and connecting it again shows the consent screen again',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      request,
      playwright,
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
    }) => {
      // GIVEN: Margaux connected "Atelier Sync", whose tool call works
      const server = await startServerWithSchema(ATELIER_APP, { env: MCP_ON })
      const clientId = await registerNativeClient(oauthClient, 'Atelier Sync')
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      const sync = await connect(oauthClient, request, clientId)
      const client = await playwright.request.newContext({ baseURL: server.url })
      try {
        expect((await listDeals(client, sync.accessToken, 1)).status()).toBe(200)

        // WHEN: she disconnects it on the connected apps page
        await page.goto(CONNECTED_APPS)
        await disconnectOnPage(page, 'Atelier Sync')

        // THEN: the page lists no connection any more, nor does the account API
        await expect(page.getByTestId('connected-app')).toHaveCount(0)
        await expect(page.getByTestId('connected-apps-empty')).toBeVisible()
        expect(await connectionsOf(request)).toEqual([])

        // AND: the client's refresh grant is refused
        const refused = await refresh(client, sync)
        expect(refused.status()).toBe(400)
        expect(await oauthErrorOf(refused)).toBe('invalid_grant')

        // AND: a tool call with the access token it still holds, which has not
        // expired and whose session is alive, is refused on its next call
        expect((await listDeals(client, sync.accessToken, 2)).status()).toBe(401)

        // WHEN: the client sends her to sign in again
        const pkce = await generatePkcePair()
        await page.goto(
          authorizeLink({
            clientId,
            redirectUri: LOOPBACK_CALLBACK,
            codeChallenge: pkce.codeChallenge,
            resource: sync.resource,
          })
        )

        // THEN: the consent screen asks her again: her earlier consent is gone
        await expect(page).toHaveURL(/\/oauth\/consent\?/)
        await expect(page.locator('#oauth-consent-allow')).toBeVisible()
      } finally {
        await client.dispose()
      }
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-056: disconnecting another person connection, or an id that does not exist, answers the same 404 and the other person connector keeps working',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      request,
      playwright,
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
      executeQuery,
    }) => {
      // GIVEN: Margaux connected "Atelier Sync"; Bastien connected nothing
      const server = await startServerWithSchema(ATELIER_APP, { env: MCP_ON })
      const clientId = await registerNativeClient(oauthClient, 'Atelier Sync')
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      const sync = await connect(oauthClient, request, clientId)
      const [margauxs] = await connectionsOf(request)
      await createAuthenticatedMember({ email: 'bastien@atelier-nord.example' })
      const client = await playwright.request.newContext({ baseURL: server.url })
      try {
        // WHEN: Bastien disconnects Margaux's connection by its id, and an id
        // that does not exist
        const hers = await request.delete(`/api/account/connected-apps/${margauxs!.id}`)
        const nobodys = await request.delete('/api/account/connected-apps/does-not-exist-7f3a')

        // THEN: both answer the same 404: nothing tells him the first exists
        expect(hers.status()).toBe(404)
        expect(nobodys.status()).toBe(404)
        expect(await hers.text()).toBe(await nobodys.text())

        // AND: Margaux's connection stands: her consent is stored, and her
        // client still calls the tools and refreshes
        const consents = await executeQuery(
          'SELECT count(*)::int AS count FROM auth.oauth_consent WHERE client_id = $1',
          [clientId]
        )
        expect(consents.rows[0].count).toBe(1)
        expect((await listDeals(client, sync.accessToken, 1)).status()).toBe(200)
        expect((await refresh(client, sync)).status()).toBe(200)
      } finally {
        await client.dispose()
      }
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-057: a signed-out visitor to the connected apps page is sent to the sign-in page with a way back, and an app with no sign-in has no such page',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the quote desk, and a visitor with no session
      await startServerWithSchema(ATELIER_APP, { env: MCP_ON })

      // WHEN: she opens the connected apps page
      const visit = await request.get(CONNECTED_APPS, { maxRedirects: 0 })

      // THEN: she is sent to sign in, with the way back to this page
      expect(visit.status()).toBe(302)
      const location = new URL(visit.headers()['location'] ?? '', 'http://app.invalid')
      expect(location.pathname).toBe('/login')
      expect(location.searchParams.get('callbackURL')).toBe(CONNECTED_APPS)

      // GIVEN: an app with no sign-in at all
      await startServerWithSchema({ name: 'brochure' })

      // THEN: it has no connected apps page
      expect((await request.get(CONNECTED_APPS, { maxRedirects: 0 })).status()).toBe(404)
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-058: the connected apps page speaks the app default language, French built in, an author rewords it under sovrium.oauthConnectedApps keys, and the consent screen links to it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedMember, oauthClient }) => {
      // GIVEN: a French atelier that rewords the page's title, and Margaux
      // signed in with "Atelier Sync" connected
      await startServerWithSchema(
        {
          ...ATELIER_APP,
          languages: {
            default: 'fr',
            supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
            translations: { fr: { 'sovrium.oauthConnectedApps.title': 'Mes applications' } },
          },
        },
        { env: MCP_ON }
      )
      const clientId = await registerNativeClient(oauthClient, 'Atelier Sync')
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      await connect(oauthClient, request, clientId)

      // WHEN: she opens the connected apps page
      await page.goto(CONNECTED_APPS)

      // THEN: the page is French, its built-in words included
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
      await expect(
        rowOf(page, 'Atelier Sync').getByRole('button', { name: 'Déconnecter' })
      ).toBeVisible()

      // AND: the author's wording replaces the built-in title
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Mes applications')

      // WHEN: she opens the consent screen of a client
      await page.goto(`/oauth/consent?client_id=${clientId}&scope=openid`)

      // THEN: it tells her where she can disconnect it later
      await expect(page.locator(`a[href="${CONNECTED_APPS}"]`)).toBeVisible()
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-059: once a client is disconnected, the claims endpoint answers its unexpired access token as a request carrying no token',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      request,
      playwright,
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
    }) => {
      // GIVEN: Margaux connected "Atelier Sync", which reads her profile from
      // the claims endpoint with its access token
      const server = await startServerWithSchema(ATELIER_APP, { env: MCP_ON })
      const clientId = await registerNativeClient(oauthClient, 'Atelier Sync')
      const margaux = await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      const sync = await connect(oauthClient, request, clientId)
      const [connection] = await connectionsOf(request)
      const client = await playwright.request.newContext({ baseURL: server.url })
      try {
        const before = await claimsFor(client, sync.accessToken)
        expect(before.status(), await before.text()).toBe(200)
        expect(((await before.json()) as { readonly sub?: unknown }).sub).toBe(margaux.user.id)

        // WHEN: she disconnects it
        const ended = await request.delete(`/api/account/connected-apps/${connection!.id}`)
        expect(ended.status(), await ended.text()).toBe(200)

        // THEN: the same token, unexpired and whose session is alive, gets the
        // answer a request with no token gets, and no profile
        const after = await claimsFor(client, sync.accessToken)
        const anonymous = await client.get('/api/auth/oauth2/userinfo')
        expect(after.status()).toBe(401)
        expect(after.status()).toBe(anonymous.status())
        expect(await after.text()).not.toContain(margaux.user.id)
      } finally {
        await client.dispose()
      }
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-060: once a client is disconnected, a resource server introspecting its unexpired access token is told the token is inactive',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, oauthClient }) => {
      // GIVEN: a ledger service that checks the tokens it receives by
      // introspection, with its own client credentials, and Margaux, who
      // connected "Atelier Sync"
      await startServerWithSchema(ATELIER_APP, { env: MCP_ON })
      const ledger = await oauthClient.registerClient({
        clientName: 'Atelier Ledger',
        redirectUris: ['https://ledger.atelier-nord.example/callback'],
        tokenEndpointAuthMethod: 'client_secret_post',
      })
      expect(ledger.client_secret, 'a confidential client holds a secret').toBeTruthy()
      const clientId = await registerNativeClient(oauthClient, 'Atelier Sync')
      const margaux = await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      const sync = await connect(oauthClient, request, clientId)
      const [connection] = await connectionsOf(request)
      const introspect = () =>
        oauthClient.introspectToken({
          token: sync.accessToken,
          clientId: ledger.client_id,
          clientSecret: ledger.client_secret!,
        })
      const before = await introspect()
      expect(before.active).toBe(true)
      expect(before.sub).toBe(margaux.user.id)

      // WHEN: she disconnects "Atelier Sync"
      const ended = await request.delete(`/api/account/connected-apps/${connection!.id}`)
      expect(ended.status(), await ended.text()).toBe(200)

      // THEN: the ledger is told the token is inactive, as the MCP endpoint
      // and the claims endpoint already refuse it
      expect(await introspect()).toEqual({ active: false })
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-061: on SQLite, disconnecting a client refuses its refresh grant and its unexpired access token, as on PostgreSQL',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      request,
      playwright,
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
    }) => {
      // GIVEN: the atelier's quote desk on SQLite, and Margaux, who connected
      // "Atelier Sync", whose tool call and refresh work
      const server = await startServerWithSchema(ATELIER_APP, {
        env: MCP_ON,
        databaseEngine: 'sqlite',
      })
      const clientId = await registerNativeClient(oauthClient, 'Atelier Sync')
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      const sync = await connect(oauthClient, request, clientId)
      const client = await playwright.request.newContext({ baseURL: server.url })
      try {
        expect((await listDeals(client, sync.accessToken, 1)).status()).toBe(200)
        const refreshed = await refresh(client, sync)
        expect(refreshed.status(), await refreshed.text()).toBe(200)
        const renewed = (await refreshed.json()) as {
          readonly access_token: string
          readonly refresh_token: string
        }
        const current = {
          ...sync,
          accessToken: renewed.access_token,
          refreshToken: renewed.refresh_token,
        }
        expect((await listDeals(client, current.accessToken, 2)).status()).toBe(200)

        // WHEN: she disconnects it through the account API
        const [connection] = await connectionsOf(request)
        expect(connection?.name).toBe('Atelier Sync')
        const ended = await request.delete(`/api/account/connected-apps/${connection!.id}`)
        expect(ended.status(), await ended.text()).toBe(200)

        // THEN: her list is empty, the newest refresh grant is refused, and a
        // tool call with either access token is refused
        expect(await connectionsOf(request)).toEqual([])
        const refused = await refresh(client, current)
        expect(refused.status()).toBe(400)
        expect(await oauthErrorOf(refused)).toBe('invalid_grant')
        expect((await listDeals(client, current.accessToken, 3)).status()).toBe(401)
        expect((await listDeals(client, sync.accessToken, 4)).status()).toBe(401)
      } finally {
        await client.dispose()
      }
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-062: once a client is disconnected, the claims endpoint refuses its unexpired access token posted as the last of several access_token form fields',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      request,
      playwright,
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
    }) => {
      // GIVEN: Margaux connected "Atelier Sync", which reads her profile by
      // posting its access token in the request body
      const server = await startServerWithSchema(ATELIER_APP, { env: MCP_ON })
      const clientId = await registerNativeClient(oauthClient, 'Atelier Sync')
      const margaux = await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      const sync = await connect(oauthClient, request, clientId)
      const [connection] = await connectionsOf(request)
      const client = await playwright.request.newContext({ baseURL: server.url })
      try {
        const before = await claimsByForm(client, [sync.accessToken])
        expect(before.status(), await before.text()).toBe(200)
        expect(((await before.json()) as { readonly sub?: unknown }).sub).toBe(margaux.user.id)

        // AND: she disconnects it
        const ended = await request.delete(`/api/account/connected-apps/${connection!.id}`)
        expect(ended.status(), await ended.text()).toBe(200)

        // WHEN: the client posts a made-up token first and the ended
        // connection's token last, the one the sign-in library reads
        const mixed = await claimsByForm(client, ['decoy', sync.accessToken])

        // THEN: it gets the answer a request with no token gets, and no profile
        const anonymous = await client.post('/api/auth/oauth2/userinfo', { form: {} })
        expect(mixed.status()).toBe(401)
        expect(mixed.status()).toBe(anonymous.status())
        expect(await mixed.text()).not.toContain(margaux.user.id)
      } finally {
        await client.dispose()
      }
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-063: an authorization code obtained before a client is disconnected is refused invalid_grant when the client redeems it afterwards',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      request,
      playwright,
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
    }) => {
      // GIVEN: Margaux allowed "Atelier Sync" on the consent screen, and the
      // client holds the code it was sent, not yet redeemed (a code lives ten
      // minutes)
      const server = await startServerWithSchema(ATELIER_APP, { env: MCP_ON })
      const clientId = await registerNativeClient(oauthClient, 'Atelier Sync')
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      const pending = await obtainCode(oauthClient, request, clientId)
      const client = await playwright.request.newContext({ baseURL: server.url })
      try {
        // AND: she disconnects it before the client redeems the code; her own
        // session, in which she allowed it, stays signed in
        const [connection] = await connectionsOf(request)
        const ended = await request.delete(`/api/account/connected-apps/${connection!.id}`)
        expect(ended.status(), await ended.text()).toBe(200)

        // WHEN: the client redeems the code
        const redeemed = await redeem(client, pending)

        // THEN: the token endpoint refuses it as an invalid grant, and hands
        // out no token: the connection the code was issued on has ended
        expect(redeemed.status(), await redeemed.text()).toBe(400)
        expect(await oauthErrorOf(redeemed)).toBe('invalid_grant')
      } finally {
        await client.dispose()
      }
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-064: a code obtained before a disconnect stays refused after the person connects the client again, and the new connection works',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      request,
      playwright,
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
    }) => {
      // GIVEN: Margaux allowed "Atelier Sync", which holds a code not yet
      // redeemed, and she disconnects it
      const server = await startServerWithSchema(ATELIER_APP, { env: MCP_ON })
      const clientId = await registerNativeClient(oauthClient, 'Atelier Sync')
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      const stale = await obtainCode(oauthClient, request, clientId)
      const [connection] = await connectionsOf(request)
      const ended = await request.delete(`/api/account/connected-apps/${connection!.id}`)
      expect(ended.status(), await ended.text()).toBe(200)

      // AND: more than a second later (consent times are kept to the whole
      // second), she connects the client again on the consent screen
      await new Promise((resolve) => setTimeout(resolve, 1100))
      const renewed = await connect(oauthClient, request, clientId)
      const client = await playwright.request.newContext({ baseURL: server.url })
      try {
        // WHEN: the client redeems the code it obtained before the disconnect
        const redeemed = await redeem(client, stale)

        // THEN: it is refused as an invalid grant: the new consent does not
        // revive what the disconnect ended
        expect(redeemed.status(), await redeemed.text()).toBe(400)
        expect(await oauthErrorOf(redeemed)).toBe('invalid_grant')

        // AND: the connection she just made works: its tool call and its
        // refresh grant succeed
        expect((await listDeals(client, renewed.accessToken, 1)).status()).toBe(200)
        const refreshed = await refresh(client, renewed)
        expect(refreshed.status(), await refreshed.text()).toBe(200)
      } finally {
        await client.dispose()
      }
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-065: a refresh token left behind with no consent for its client is refused invalid_grant, and the refusal removes it',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      request,
      playwright,
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
      executeQuery,
    }) => {
      // GIVEN: Margaux connected "Atelier Sync", whose refresh grant works
      const server = await startServerWithSchema(ATELIER_APP, { env: MCP_ON })
      const clientId = await registerNativeClient(oauthClient, 'Atelier Sync')
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      const sync = await connect(oauthClient, request, clientId)

      // AND: her consent is gone while a refresh token of the client stays
      // stored: the state an ending leaves when a refresh lands between its
      // deletes, set here directly
      await executeQuery('DELETE FROM auth.oauth_consent WHERE client_id = $1', [clientId])
      const left = await executeQuery(
        'SELECT count(*)::int AS count FROM auth.oauth_refresh_token WHERE client_id = $1',
        [clientId]
      )
      expect(left.rows[0].count).toBeGreaterThan(0)
      const client = await playwright.request.newContext({ baseURL: server.url })
      try {
        // WHEN: the client refreshes with that token
        const refused = await refresh(client, sync)

        // THEN: the token endpoint refuses it as an invalid grant
        expect(refused.status(), await refused.text()).toBe(400)
        expect(await oauthErrorOf(refused)).toBe('invalid_grant')

        // AND: the refusal ends what was left of the connection: no refresh
        // token of the client is stored for her any more
        const after = await executeQuery(
          'SELECT count(*)::int AS count FROM auth.oauth_refresh_token WHERE client_id = $1',
          [clientId]
        )
        expect(after.rows[0].count).toBe(0)
      } finally {
        await client.dispose()
      }
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-066: a refresh token left behind by an ending is refused after the person connects the client again, the refusal removes it, and the new connection keeps working',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      request,
      playwright,
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
      executeQuery,
    }) => {
      // GIVEN: Margaux connected "Atelier Sync", and an ending of that
      // connection was interrupted: her consent is gone, but the refresh token
      // the client held stays stored (the state -065 seeds)
      const server = await startServerWithSchema(ATELIER_APP, { env: MCP_ON })
      const clientId = await registerNativeClient(oauthClient, 'Atelier Sync')
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      const leftover = await connect(oauthClient, request, clientId)
      await executeQuery('DELETE FROM auth.oauth_consent WHERE client_id = $1', [clientId])
      const storedRefreshTokens = async (): Promise<number> =>
        (
          await executeQuery(
            'SELECT count(*)::int AS count FROM auth.oauth_refresh_token WHERE client_id = $1',
            [clientId]
          )
        ).rows[0].count

      // AND: more than a second later (consent times are kept to the whole
      // second), she connects the client again on the consent screen, which
      // stores a refresh token of its own beside the one left behind
      await new Promise((resolve) => setTimeout(resolve, 1100))
      const renewed = await connect(oauthClient, request, clientId)
      expect(await storedRefreshTokens()).toBe(2)
      const client = await playwright.request.newContext({ baseURL: server.url })
      try {
        // WHEN: the refresh token left behind is presented at the token endpoint
        const stale = await refresh(client, leftover)

        // THEN: it is refused as an invalid grant: the new consent does not
        // revive what the ending ended
        expect(stale.status(), await stale.text()).toBe(400)
        expect(await oauthErrorOf(stale)).toBe('invalid_grant')

        // AND: the refusal removes the leftover token, and only it: the token of
        // the connection she just made stays stored
        expect(await storedRefreshTokens()).toBe(1)

        // AND: the connection she just made keeps working: it is still listed,
        // its tool call succeeds, and its refresh grant yields new tokens
        expect((await connectionsOf(request)).map((row) => row.name)).toEqual(['Atelier Sync'])
        expect((await listDeals(client, renewed.accessToken, 1)).status()).toBe(200)
        const refreshed = await refresh(client, renewed)
        expect(refreshed.status(), await refreshed.text()).toBe(200)
      } finally {
        await client.dispose()
      }
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-067: an administrator removing an account ends its connections, and no access token any client holds for it is left stored',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      request,
      playwright,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      oauthClient,
      executeQuery,
    }) => {
      // GIVEN: Hélène administers the atelier; Yanis, a member, connected
      // "Atelier Sync" for AI, and signed in to "Atelier Agenda", a calendar
      // that asked for his profile only: no MCP resource and no offline_access,
      // so it holds an opaque access token the server keeps stored, and no
      // refresh token
      const server = await startServerWithSchema(ATELIER_APP, { env: MCP_ON })
      const helene = {
        email: 'helene@atelier-nord.example',
        password: 'Helene-Admin-2026!',
        name: 'Hélène Roux',
      }
      await createAuthenticatedAdmin(helene)
      const syncId = await registerNativeClient(oauthClient, 'Atelier Sync')
      const agenda = await oauthClient.registerClient({
        clientName: 'Atelier Agenda',
        redirectUris: [LOOPBACK_CALLBACK],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'client_secret_post',
      })
      const yanis = await createAuthenticatedMember({ email: 'yanis@atelier-nord.example' })
      const sync = await connect(oauthClient, request, syncId)
      const pkce = await generatePkcePair()
      const { code } = await oauthClient.getAuthorizationCodeWithPkce({
        clientId: agenda.client_id,
        redirectUri: LOOPBACK_CALLBACK,
        scope: 'openid profile',
        codeChallenge: pkce.codeChallenge,
        codeChallengeMethod: 'S256',
      })
      const calendar = await oauthClient.exchangeCode({
        clientId: agenda.client_id,
        clientSecret: agenda.client_secret,
        code,
        redirectUri: LOOPBACK_CALLBACK,
        codeVerifier: pkce.codeVerifier,
      })
      expect(calendar.refresh_token, 'no offline_access, no refresh token').toBeFalsy()
      const storedAgendaTokens = async (): Promise<number> =>
        (
          await executeQuery(
            'SELECT count(*)::int AS count FROM auth.oauth_access_token WHERE client_id = $1',
            [agenda.client_id]
          )
        ).rows[0].count
      expect(await storedAgendaTokens()).toBe(1)
      const client = await playwright.request.newContext({ baseURL: server.url })
      try {
        expect((await listDeals(client, sync.accessToken, 1)).status()).toBe(200)

        // WHEN: Hélène removes Yanis's account
        await signIn(helene)
        const removed = await request.post('/api/auth/admin/remove-user', {
          data: { userId: yanis.user.id },
        })
        expect(removed.status(), await removed.text()).toBe(200)

        // THEN: his AI connection has ended: its refresh grant is refused as an
        // invalid grant, and its unexpired access token is refused 401
        const refused = await refresh(client, sync)
        expect(refused.status(), await refused.text()).toBe(400)
        expect(await oauthErrorOf(refused)).toBe('invalid_grant')
        expect((await listDeals(client, sync.accessToken, 2)).status()).toBe(401)

        // AND: the calendar introspecting the token it holds is told it is
        // inactive, and the claims endpoint answers it as a request with no token
        expect(
          await oauthClient.introspectToken({
            clientId: agenda.client_id,
            clientSecret: agenda.client_secret!,
            token: calendar.access_token,
          })
        ).toEqual({ active: false })
        expect((await claimsFor(client, calendar.access_token)).status()).toBe(401)

        // AND: no access token the calendar held for him is left stored: the
        // removal ends his connections as every other ending does, rather than
        // leaving a token behind with no account
        expect(await storedAgendaTokens()).toBe(0)
      } finally {
        await client.dispose()
      }
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-068: an opaque access token whose stored row survived the end of its connection is answered at the claims endpoint as a request carrying no token, and reported inactive to a resource server introspecting it',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      playwright,
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
      executeQuery,
    }) => {
      // GIVEN: "Atelier Agenda", a calendar with a backend that keeps its own
      // secret, and Margaux, a member, who signed in to it for her profile:
      // no MCP resource, so it holds an opaque access token the server keeps
      // stored
      const server = await startServerWithSchema(ATELIER_APP)
      const agenda = await oauthClient.registerClient({
        clientName: 'Atelier Agenda',
        redirectUris: [LOOPBACK_CALLBACK],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'client_secret_post',
      })
      expect(agenda.client_secret, 'a confidential client holds a secret').toBeTruthy()
      const margaux = await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      const pkce = await generatePkcePair()
      const { code } = await oauthClient.getAuthorizationCodeWithPkce({
        clientId: agenda.client_id,
        redirectUri: LOOPBACK_CALLBACK,
        scope: 'openid email profile',
        codeChallenge: pkce.codeChallenge,
        codeChallengeMethod: 'S256',
      })
      const calendar = await oauthClient.exchangeCode({
        clientId: agenda.client_id,
        clientSecret: agenda.client_secret,
        code,
        redirectUri: LOOPBACK_CALLBACK,
        codeVerifier: pkce.codeVerifier,
      })
      expect(calendar.access_token.split('.'), 'an opaque token, not a JWT').not.toHaveLength(3)
      const storedAccessTokens = async (): Promise<number> =>
        (
          await executeQuery(
            'SELECT count(*)::int AS count FROM auth.oauth_access_token WHERE client_id = $1',
            [agenda.client_id]
          )
        ).rows[0].count
      const client = await playwright.request.newContext({ baseURL: server.url })
      try {
        // AND: while the connection stands, the claims endpoint answers her
        // profile and the calendar's backend is told the token is active
        const before = await claimsFor(client, calendar.access_token)
        expect(before.status(), await before.text()).toBe(200)
        expect(((await before.json()) as { readonly email?: unknown }).email).toBe(
          margaux.user.email
        )
        expect(
          await introspectAs(client, agenda, calendar.access_token, 'access_token')
        ).toMatchObject({ active: true, sub: margaux.user.id })

        // WHEN: her consent is removed and none of its tokens, as an ending
        // that stopped part way leaves it
        await removeConsentLeavingTokens(executeQuery, agenda.client_id)

        // AND: the access token's stored row is still there
        expect(await storedAccessTokens()).toBe(1)

        // THEN: the claims endpoint answers the token as it answers a request
        // carrying no token, and gives no profile
        const after = await claimsFor(client, calendar.access_token)
        const anonymous = await client.get('/api/auth/oauth2/userinfo')
        expect(after.status()).toBe(401)
        expect(after.status()).toBe(anonymous.status())
        expect(await after.text()).not.toContain(margaux.user.email)

        // AND: the calendar's backend introspecting it is told it is inactive
        expect(await introspectAs(client, agenda, calendar.access_token, 'access_token')).toEqual({
          active: false,
        })
      } finally {
        await client.dispose()
      }
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-069: a refresh token whose connection no longer stands is reported inactive to a resource server introspecting it, as the token endpoint refuses it',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      playwright,
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
      executeQuery,
    }) => {
      // GIVEN: "Atelier Agenda", a calendar with a backend that keeps its own
      // secret, and Margaux, a member, who signed in to it asking to stay
      // connected (offline_access): it holds an opaque refresh token
      const server = await startServerWithSchema(ATELIER_APP)
      const agenda = await oauthClient.registerClient({
        clientName: 'Atelier Agenda',
        redirectUris: [LOOPBACK_CALLBACK],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'client_secret_post',
        grantTypes: ['authorization_code', 'refresh_token'],
      })
      expect(agenda.client_secret, 'a confidential client holds a secret').toBeTruthy()
      const margaux = await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      const pkce = await generatePkcePair()
      const { code } = await oauthClient.getAuthorizationCodeWithPkce({
        clientId: agenda.client_id,
        redirectUri: LOOPBACK_CALLBACK,
        scope: 'openid email profile offline_access',
        codeChallenge: pkce.codeChallenge,
        codeChallengeMethod: 'S256',
      })
      const calendar = await oauthClient.exchangeCode({
        clientId: agenda.client_id,
        clientSecret: agenda.client_secret,
        code,
        redirectUri: LOOPBACK_CALLBACK,
        codeVerifier: pkce.codeVerifier,
      })
      expect(calendar.refresh_token, 'offline_access grants a refresh token').toBeTruthy()
      const refreshToken = calendar.refresh_token!
      const storedRefreshTokens = async (): Promise<number> =>
        (
          await executeQuery(
            'SELECT count(*)::int AS count FROM auth.oauth_refresh_token WHERE client_id = $1',
            [agenda.client_id]
          )
        ).rows[0].count
      const client = await playwright.request.newContext({ baseURL: server.url })
      try {
        // AND: while the connection stands, the calendar's backend is told the
        // refresh token is active
        expect(await introspectAs(client, agenda, refreshToken, 'refresh_token')).toMatchObject({
          active: true,
          sub: margaux.user.id,
        })

        // WHEN: her consent is removed and none of its tokens, as an ending
        // that stopped part way leaves it
        await removeConsentLeavingTokens(executeQuery, agenda.client_id)

        // AND: the refresh token's stored row is still there, and no refresh
        // has been tried that could remove it
        expect(await storedRefreshTokens()).toBe(1)

        // THEN: the calendar's backend introspecting it is told it is inactive
        expect(await introspectAs(client, agenda, refreshToken, 'refresh_token')).toEqual({
          active: false,
        })

        // AND: the token endpoint refuses it as an invalid grant, so the two
        // readers agree
        const refused = await client.post('/api/auth/oauth2/token', {
          form: {
            grant_type: 'refresh_token',
            refresh_token: refreshToken,
            client_id: agenda.client_id,
            client_secret: agenda.client_secret!,
          },
        })
        expect(refused.status(), await refused.text()).toBe(400)
        expect(await oauthErrorOf(refused)).toBe('invalid_grant')
      } finally {
        await client.dispose()
      }
    }
  )

  // DEC-1735: what a client may say about itself, at the source.
  test(
    'APP-AUTH-OAUTH-SERVER-071: registration refuses a client name longer than 100 characters or holding a control or text-direction character, a redirect URI longer than 2048 characters, more than 10 redirect URIs and an address field longer than 2048 characters, as invalid_client_metadata with nothing stored; a name of exactly 100 characters is stored and shown whole',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, createAuthenticatedMember, executeQuery, request }) => {
      // GIVEN: an operator who opened registration to every caller, as one
      // running a public MCP server does
      await startServerWithSchema(
        { name: 'atelier-crm', auth: { strategies: [{ type: 'emailAndPassword' }] } },
        { env: { SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION: 'true' } }
      )
      const callback = 'http://127.0.0.1:33418/callback'
      const register = (metadata: Readonly<Record<string, unknown>>) =>
        request.post('/api/auth/oauth2/register', {
          headers: { 'Content-Type': 'application/json' },
          data: {
            client_name: 'Atelier Sync',
            redirect_uris: [callback],
            application_type: 'native',
            token_endpoint_auth_method: 'none',
            ...metadata,
          },
        })
      const longest = `Atelier Sync ${'x'.repeat(200)}`.slice(0, 100)
      const before = await storedClientCount(executeQuery)

      // WHEN: a caller registers clients that say too much, or say it in disguise
      const refused = [
        { client_name: `${longest}x` },
        { client_name: 'Atelier Sync \u202Eexe.tnemyap' },
        { client_name: 'Atelier Sync\nApproved by your administrator' },
        { redirect_uris: [`${callback}?pad=${'a'.repeat(2048)}`] },
        {
          redirect_uris: Array.from(
            { length: 11 },
            (_, i) => `http://127.0.0.1:${String(33_420 + i)}/callback`
          ),
        },
        { logo_uri: `https://sync.atelier-crm.example/logo.png?pad=${'a'.repeat(2048)}` },
      ]
      for (const metadata of refused) {
        const response = await register(metadata)

        // THEN: each is refused as metadata the server will not keep
        expect(response.status(), JSON.stringify(metadata).slice(0, 80)).toBe(400)
        expect(await response.json()).toMatchObject({ error: 'invalid_client_metadata' })
      }

      // AND: none of them was stored
      expect(await storedClientCount(executeQuery)).toBe(before)

      // WHEN: a client names itself with exactly 100 characters
      const accepted = await register({ client_name: longest })
      expect(accepted.status(), await accepted.text()).toBe(201)
      const { client_id } = (await accepted.json()) as { readonly client_id: string }

      // THEN: the consent screen shows the name whole
      await createAuthenticatedMember({ email: 'margaux@atelier-crm.example' })
      const consent = await request.get(
        `/oauth/consent?client_id=${encodeURIComponent(client_id)}&scope=openid`
      )
      expect(consent.status()).toBe(200)
      expect(await consent.text()).toContain(longest)
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-072: a metadata document whose client name is longer than 100 characters or holds a control or text-direction character is refused as invalid_client and no client is stored; a document naming itself with 100 characters is let in',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, createAuthenticatedMember, executeQuery, request }) => {
      // GIVEN: three documents on one https host: one whose name runs past
      // 100 characters, one hiding a right-to-left override in its name, and
      // one whose name is exactly 100 characters
      const longest = `Claude ${'x'.repeat(200)}`.slice(0, 100)
      const served = await startMetadataDocumentHost('named-client.test', {
        '/oauth/too-long': { document: documentNamed(`${longest}x`) },
        '/oauth/disguised': { document: documentNamed('Claude \u202Eexe.tnemyap') },
        '/oauth/longest': { document: documentNamed(longest) },
      })
      try {
        await startServerWithSchema(
          { name: 'atelier-crm', auth: { strategies: [{ type: 'emailAndPassword' }] } },
          { env: { MCP_ENABLED: 'true', ...served.serverEnv } }
        )
        await createAuthenticatedMember({ email: 'margaux@atelier-crm.example' })

        for (const path of ['/oauth/too-long', '/oauth/disguised']) {
          // WHEN: each address is named as a client id
          const response = await openAuthorize(request, served.url(path), CLAUDE_HOSTED_CALLBACK)

          // THEN: it is refused as an unusable client, and nothing is stored for it
          expect(response.status()).toBe(400)
          expect(response.headers()['location'] ?? '').not.toContain('claude.ai')
          expect(await response.json()).toMatchObject({ error: 'invalid_client' })
          expect(await storedClientCount(executeQuery, served.url(path))).toBe(0)
        }

        // WHEN: the document naming itself with 100 characters is named
        const accepted = await openAuthorize(
          request,
          served.url('/oauth/longest'),
          CLAUDE_HOSTED_CALLBACK
        )

        // THEN: the person is taken on towards consent, and the client is stored by that name
        expect(accepted.status()).toBeGreaterThanOrEqual(300)
        expect(accepted.status()).toBeLessThan(400)
        const stored = await executeQuery(
          `SELECT name FROM auth.oauth_client WHERE client_id = $1`,
          [served.url('/oauth/longest')]
        )
        expect(stored.rows).toEqual([{ name: longest }])
      } finally {
        await served.close()
      }
    }
  )

  // DEC-1735 point 4: a name stored before the rule is shown cut, everywhere.
  test(
    'APP-AUTH-OAUTH-SERVER-073: a client name stored longer than 100 characters is shown as its first 100 characters and an ellipsis on the consent screen, the connected apps page and the account API, and the console list of connected clients',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      oauthClient,
      executeQuery,
    }) => {
      // GIVEN: Margaux connected "Atelier Sync", whose stored name was since
      // padded to 5,000 characters, as a row written before the rule can be
      const helene = {
        email: 'helene@atelier-nord.example',
        password: 'Helene-Admin-2026!',
        name: 'Hélène Roux',
      }
      await startServerWithSchema(ATELIER_APP, { env: MCP_ON })
      await createAuthenticatedAdmin(helene)
      const clientId = await registerNativeClient(oauthClient, 'Atelier Sync')
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      await connect(oauthClient, request, clientId)
      const stored = `Atelier Sync ${'x'.repeat(4987)}`
      await executeQuery(`UPDATE auth.oauth_client SET name = $1 WHERE client_id = $2`, [
        stored,
        clientId,
      ])
      const shown = `${stored.slice(0, 100)}…`

      // WHEN: she reads her connections, by the account API and on the page
      const [connection] = await connectionsOf(request)
      await page.goto(CONNECTED_APPS)

      // THEN: both show the first 100 characters and an ellipsis, never more
      expect(connection!.name).toBe(shown)
      await expect(page.getByTestId('connected-app')).toHaveCount(1)
      const pageText = (await page.getByTestId('connected-app').textContent()) ?? ''
      expect(pageText).toContain(shown)
      expect(pageText).not.toContain(stored.slice(0, 101))

      // AND WHEN: the consent screen opens for that client
      const consent = await request.get(
        `/oauth/consent?client_id=${encodeURIComponent(clientId)}&scope=openid`
      )
      const consentHtml = await consent.text()

      // THEN: it shows the same cut name
      expect(consentHtml).toContain(shown)
      expect(consentHtml).not.toContain(stored.slice(0, 101))

      // AND WHEN: the administrator lists the connected clients in the console
      await signIn(helene)
      const listed = (await (await request.get('/api/admin/mcp/clients')).json()) as {
        readonly clients: ReadonlyArray<{ readonly name: string | null }>
      }

      // THEN: the console's row names it the same way
      expect(listed.clients.map((row) => row.name)).toEqual([shown])
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-070: a client presenting only its client_id is refused 401 invalid_client at /introspect even when its stored row is marked public, with the same answer as an unknown client id, and learns nothing about the token',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      startServerWithSchema,
      createAuthenticatedUser,
      oauthClient,
      request,
      executeQuery,
    }) => {
      // GIVEN: Lucie's desktop client, a public client, holds a valid token of
      // hers, and its stored row is marked public
      await startServerWithSchema({
        name: 'crm',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      const lucie = await createAuthenticatedUser({
        email: 'lucie.fontaine@example.com',
        password: 'SuperSecret123!',
        name: 'Lucie Fontaine',
      })
      const redirectUri = 'http://localhost:33418/cb-desktop'
      const { client_id } = await oauthClient.registerClient({
        clientName: 'Desk Notes',
        redirectUris: [redirectUri],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })
      const pkce = await generatePkcePair()
      const { code } = await oauthClient.getAuthorizationCodeWithPkce({
        clientId: client_id,
        redirectUri,
        scope: 'openid',
        codeChallenge: pkce.codeChallenge,
        codeChallengeMethod: 'S256',
      })
      const tokens = await oauthClient.exchangeCode({
        clientId: client_id,
        code,
        redirectUri,
        codeVerifier: pkce.codeVerifier,
      })
      await executeQuery('UPDATE auth.oauth_client SET public = true WHERE client_id = $1', [
        client_id,
      ])

      // WHEN: anyone who knows the client id (it is public) asks whether the
      // token is live, presenting that id and no client secret
      const introspect = (clientId: string) =>
        request.post('/api/auth/oauth2/introspect', {
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          data: new URLSearchParams({ token: tokens.access_token, client_id: clientId }).toString(),
        })
      const known = await introspect(client_id)
      const unknown = await introspect('client-nobody-registered-4e1b')

      // THEN: refused for lack of client authentication, as for a client id
      // nobody registered: the same status and the same body
      expect(known.status()).toBe(401)
      const knownBody = await known.text()
      expect((JSON.parse(knownBody) as { error?: string }).error).toBe('invalid_client')
      expect(unknown.status()).toBe(401)
      expect(knownBody).toBe(await unknown.text())

      // AND: the answer says nothing about the token: not whether it is
      // active, nor whose it is
      expect(knownBody).not.toContain('active')
      expect(knownBody).not.toContain(lucie.user.id)
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-079: a read-only connection row names the tables the account may read and no automation, and a read-and-change row names every table the account reaches and every manual automation it may start, on the page and in the account API',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedMember, oauthClient }) => {
      // GIVEN: the bakery's back office with MCP on and no AI-specific key, and
      // Louise, a member, who connected "Fournil Lecture" read only and
      // "Fournil Atelier" to read and change
      await startServerWithSchema(BAKERY_APP, { env: MCP_ON })
      const readerId = await registerNativeClient(oauthClient, 'Fournil Lecture')
      const writerId = await registerNativeClient(oauthClient, 'Fournil Atelier')
      await createAuthenticatedMember({ email: 'louise@fournil-saint-jean.example' })
      await connect(oauthClient, request, readerId, { access: 'read' })
      await connect(oauthClient, request, writerId, { access: 'full' })

      // WHEN: she asks the account API for her connections
      const connections = await connectionsOf(request)
      const reader = connections.find((connection) => connection.name === 'Fournil Lecture')
      const writer = connections.find((connection) => connection.name === 'Fournil Atelier')

      // THEN: the read-only row names the one table she may read, and no automation
      expect(reader).toMatchObject({ access: 'read', tables: ['orders'], automations: [] })

      // AND: the read-and-change row names the orders she reads and writes,
      // the receipts she may file without reading them, and the automation
      // she may start, but neither the price list nor the admin-only purge
      expect(writer).toMatchObject({ access: 'full', automations: ['send-weekly-digest'] })
      expect([...(writer?.tables ?? [])].sort()).toEqual(['orders', 'receipts'])

      // WHEN: she opens the connected apps page
      await page.goto(CONNECTED_APPS)

      // THEN: the page says the same as the account API, row by row
      const readerRow = rowOf(page, 'Fournil Lecture')
      await expect(readerRow.getByTestId('connected-app-tables').getByRole('listitem')).toHaveText([
        'orders',
      ])
      await expect(readerRow.getByTestId('connected-app-automations')).toHaveCount(0)
      const writerRow = rowOf(page, 'Fournil Atelier')
      await expect(writerRow.getByTestId('connected-app-tables').getByRole('listitem')).toHaveText([
        'orders',
        'receipts',
      ])
      await expect(
        writerRow.getByTestId('connected-app-automations').getByRole('listitem')
      ).toHaveText(['send-weekly-digest'])
      await expect(page.locator('body')).not.toContainText('purge-archive')
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-080: on an instance whose operator turned MCP on with the stdio transport, which serves no AI tool over HTTP, a connection row names no table and no automation, on the page and in the account API',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedMember, oauthClient }) => {
      // GIVEN: the bakery's back office started with MCP_ENABLED=true and
      // MCP_TRANSPORT=stdio, so the HTTP MCP route is not mounted, and Louise,
      // a member, who connected "Fournil Atelier" to read and change; the
      // instance refuses the MCP resource, so the app asked for her identity only
      await startServerWithSchema(BAKERY_APP, {
        env: { MCP_ENABLED: 'true', MCP_TRANSPORT: 'stdio' },
      })
      const clientId = await registerNativeClient(oauthClient, 'Fournil Atelier')
      await createAuthenticatedMember({ email: 'louise@fournil-saint-jean.example' })
      const connector = await connect(oauthClient, request, clientId, { resource: 'none' })

      // AND: no AI tool is served: the client's own token finds no MCP endpoint
      const toolCall = await request.post('/mcp', {
        headers: buildMcpRequestHeaders('tools/list', {}, connector.accessToken),
        data: buildMcpRequestBody(1, 'tools/list', {}),
      })
      expect(toolCall.status()).toBe(404)

      // WHEN: she asks the account API for her connections
      const connections = await connectionsOf(request)

      // THEN: the connection is listed with her role, as on any instance
      expect(connections).toHaveLength(1)
      expect(connections[0]).toMatchObject({ name: 'Fournil Atelier', role: 'member' })

      // AND: it names no table and no automation, since no tool reaches them
      expect(connections[0]).toMatchObject({ tables: [], automations: [] })

      // WHEN: she opens the connected apps page
      await page.goto(CONNECTED_APPS)

      // THEN: the row is there, and names neither a table nor an automation
      const row = rowOf(page, 'Fournil Atelier')
      await expect(row).toContainText('member')
      await expect(row.getByTestId('connected-app-tables')).toHaveCount(0)
      await expect(row.getByTestId('connected-app-automations')).toHaveCount(0)
      await expect(page.locator('body')).not.toContainText('send-weekly-digest')
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-082: signing out of her other devices ends every client connection the person gave, as changing her password with the same choice does, and keeps her API keys working',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      request,
      playwright,
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
    }) => {
      // GIVEN: Margaux connected "Atelier Sync", whose tool call works, and
      // holds an API key for her reporting script
      const server = await startServerWithSchema(
        { ...ATELIER_APP, auth: { ...ATELIER_APP.auth, apiKeys: true } },
        { env: MCP_ON }
      )
      const clientId = await registerNativeClient(oauthClient, 'Atelier Sync')
      await createAuthenticatedMember({
        email: 'margaux@atelier-nord.example',
        password: 'Atelier-Nord-2026!',
        name: 'Margaux Petit',
      })
      const sync = await connect(oauthClient, request, clientId)
      const minted = await request.post('/api/auth/api-key/create', {
        data: { name: 'Weekly report' },
      })
      expect(minted.status()).toBe(200)
      const { key } = (await minted.json()) as { key: string }
      const client = await playwright.request.newContext({ baseURL: server.url })
      try {
        expect((await listDeals(client, sync.accessToken, 1)).status()).toBe(200)
        expect(
          (
            await client.get('/api/tables/deals/records', { headers: { 'x-api-key': key } })
          ).status()
        ).toBe(200)

        // WHEN: she signs out of her other devices
        const signedOut = await request.post('/api/auth/revoke-other-sessions', { data: {} })
        expect(signedOut.status()).toBe(200)

        // THEN: the account API lists no connection any more
        expect(await connectionsOf(request)).toEqual([])

        // AND: the client's refresh grant is refused
        const refused = await refresh(client, sync)
        expect(refused.status()).toBe(400)
        expect(await oauthErrorOf(refused)).toBe('invalid_grant')

        // AND: the access token it still holds is refused on its next call
        expect((await listDeals(client, sync.accessToken, 2)).status()).toBe(401)

        // AND: her API key, which is not a device, keeps working
        expect(
          (
            await client.get('/api/tables/deals/records', { headers: { 'x-api-key': key } })
          ).status()
        ).toBe(200)
      } finally {
        await client.dispose()
      }
    }
  )

  test(
    "APP-AUTH-OAUTH-SERVER-091: an administrator recording a client, or changing one, with a name the route does not know, scopes for scope, is refused with 400 naming it and nothing is stored, and the client's scope is the one she gives it",
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: an atelier whose administrator records the clients its people may connect
      await startServerWithSchema(
        { name: 'atelier-crm', auth: { strategies: [{ type: 'emailAndPassword' }] } },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin({ email: 'margaux@atelier-crm.example' })
      // WHEN: a request holds a name the route does not know
      // THEN: it is refused and changes nothing (in a helper, which the regression walks too)
      await expectUnknownNameRecordsNoClient(request)
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-CONNECTED-APPS-REGRESSION:a person connects two clients, sees both on the connected apps page, disconnects one, and only that one stops working',
    { tag: ['@regression', '@domain:auth'] },
    async ({
      page,
      request,
      playwright,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedUser,
      signIn,
      oauthClient,
      executeQuery,
    }) => {
      const server = await startServerWithSchema(ATELIER_APP, { env: MCP_ON })
      const client = await playwright.request.newContext({ baseURL: server.url })
      try {
        const syncId = await registerNativeClient(oauthClient, 'Atelier Sync')
        const devisId = await registerNativeClient(oauthClient, 'Devis Express')
        // A resource server checking tokens by introspection, for -060
        const ledger = await oauthClient.registerClient({
          clientName: 'Atelier Ledger',
          redirectUris: ['https://ledger.atelier-nord.example/callback'],
          tokenEndpointAuthMethod: 'client_secret_post',
        })
        const margaux = await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
        const sync = await connect(oauthClient, request, syncId)
        const devis = await connect(oauthClient, request, devisId)
        // The code and the connection the -063 to -065 steps carry from one to the next
        let stale: PendingCode | undefined
        let renewed: Connector | undefined

        await test.step('APP-AUTH-OAUTH-SERVER-052: a person who connected a registered client sees it on the connected apps page with its name, its unverified redirect origin, when she connected it, when it last obtained access, her role and the tables open to AI she reaches', async () => {
          await page.goto(CONNECTED_APPS)
          await expect(page.getByTestId('connected-app')).toHaveCount(2)
          const row = rowOf(page, 'Atelier Sync')
          await expect(row).toContainText('Unverified')
          await expect(row).toContainText('member')
          await expect(row.getByTestId('connected-app-tables').getByRole('listitem')).toHaveText([
            'deals',
          ])
        })

        await test.step('APP-AUTH-OAUTH-SERVER-054: the account API answers the caller own connections only, an empty list to a person who connected nothing, and 401 to a caller with no session', async () => {
          const names = (await connectionsOf(request)).map((connection) => connection.name)
          expect([...names].sort()).toEqual(['Atelier Sync', 'Devis Express'])
          expect((await client.get('/api/account/connected-apps')).status()).toBe(401)
        })

        await test.step('APP-AUTH-OAUTH-SERVER-055: disconnecting a client on the page removes it from the list, refuses its refresh grant and its unexpired access token, and connecting it again shows the consent screen again', async () => {
          await page.goto(CONNECTED_APPS)
          await expect(page.getByTestId('connected-app')).toHaveCount(2)
          await disconnectOnPage(page, 'Atelier Sync')
          await expect(page.getByTestId('connected-app')).toHaveCount(1)
          expect((await refresh(client, sync)).status()).toBe(400)
          expect((await listDeals(client, sync.accessToken, 1)).status()).toBe(401)
          // The other connection is untouched
          expect((await listDeals(client, devis.accessToken, 2)).status()).toBe(200)
          expect((await refresh(client, devis)).status()).toBe(200)
        })

        await test.step('APP-AUTH-OAUTH-SERVER-056: disconnecting another person connection, or an id that does not exist, answers the same 404 and the other person connector keeps working', async () => {
          const unknown = await request.delete('/api/account/connected-apps/does-not-exist-7f3a')
          expect(unknown.status()).toBe(404)
        })

        await test.step('APP-AUTH-OAUTH-SERVER-060: once a client is disconnected, a resource server introspecting its unexpired access token is told the token is inactive', async () => {
          // The connection still standing is reported active, for its person
          const live = await introspectFor(oauthClient, ledger, devis.accessToken)
          expect(live.active).toBe(true)
          expect(live.sub).toBe(margaux.user.id)
          // The one disconnected at -055 is inactive, and names nothing
          expect(await introspectFor(oauthClient, ledger, sync.accessToken)).toEqual({
            active: false,
          })
        })

        await test.step('APP-AUTH-OAUTH-SERVER-059: once a client is disconnected, the claims endpoint answers its unexpired access token as a request carrying no token', async () => {
          expect((await claimsFor(client, devis.accessToken)).status()).toBe(200)
          const devisRow = (await connectionsOf(request)).find(
            (row) => row.name === 'Devis Express'
          )
          const ended = await request.delete(`/api/account/connected-apps/${devisRow!.id}`)
          expect(ended.status(), await ended.text()).toBe(200)
          expect((await claimsFor(client, devis.accessToken)).status()).toBe(401)
        })

        await test.step('APP-AUTH-OAUTH-SERVER-062: once a client is disconnected, the claims endpoint refuses its unexpired access token posted as the last of several access_token form fields', async () => {
          // "Devis Express" was disconnected at -059; its token posted last is
          // the one the sign-in library reads, and it is refused
          const mixed = await claimsByForm(client, ['decoy', devis.accessToken])
          expect(mixed.status()).toBe(401)
          expect(await mixed.text()).not.toContain(margaux.user.id)
        })

        await test.step('APP-AUTH-OAUTH-SERVER-063: an authorization code obtained before a client is disconnected is refused invalid_grant when the client redeems it afterwards', async () => {
          // "Atelier Sync" was disconnected at -055; she allows it again and the
          // client keeps the code, then she disconnects it before it is redeemed
          stale = await obtainCode(oauthClient, request, syncId)
          const syncRow = (await connectionsOf(request)).find((row) => row.name === 'Atelier Sync')
          const ended = await request.delete(`/api/account/connected-apps/${syncRow!.id}`)
          expect(ended.status(), await ended.text()).toBe(200)
          const redeemed = await redeem(client, stale)
          expect(redeemed.status(), await redeemed.text()).toBe(400)
          expect(await oauthErrorOf(redeemed)).toBe('invalid_grant')
        })

        await test.step('APP-AUTH-OAUTH-SERVER-064: a code obtained before a disconnect stays refused after the person connects the client again, and the new connection works', async () => {
          // More than a second later: consent times are kept to the whole second
          await new Promise((resolve) => setTimeout(resolve, 1100))
          renewed = await connect(oauthClient, request, syncId)
          const redeemed = await redeem(client, stale!)
          expect(redeemed.status(), await redeemed.text()).toBe(400)
          expect(await oauthErrorOf(redeemed)).toBe('invalid_grant')
          expect((await listDeals(client, renewed.accessToken, 3)).status()).toBe(200)
          const refreshed = await refresh(client, renewed)
          expect(refreshed.status(), await refreshed.text()).toBe(200)
          const rotated = (await refreshed.json()) as { readonly refresh_token: string }
          renewed = { ...renewed, refreshToken: rotated.refresh_token }
        })

        await test.step('APP-AUTH-OAUTH-SERVER-065: a refresh token left behind with no consent for its client is refused invalid_grant, and the refusal removes it', async () => {
          await executeQuery('DELETE FROM auth.oauth_consent WHERE client_id = $1', [syncId])
          const countLeft = async () =>
            (
              await executeQuery(
                'SELECT count(*)::int AS count FROM auth.oauth_refresh_token WHERE client_id = $1',
                [syncId]
              )
            ).rows[0].count
          expect(await countLeft()).toBeGreaterThan(0)
          const refused = await refresh(client, renewed!)
          expect(refused.status(), await refused.text()).toBe(400)
          expect(await oauthErrorOf(refused)).toBe('invalid_grant')
          expect(await countLeft()).toBe(0)
        })

        await test.step('APP-AUTH-OAUTH-SERVER-066: a refresh token left behind by an ending is refused after the person connects the client again, the refusal removes it, and the new connection keeps working', async () => {
          // An interrupted ending of a fresh "Atelier Sync" connection: the
          // consent goes, its refresh token stays
          const leftover = await connect(oauthClient, request, syncId)
          await executeQuery('DELETE FROM auth.oauth_consent WHERE client_id = $1', [syncId])
          const countStored = async () =>
            (
              await executeQuery(
                'SELECT count(*)::int AS count FROM auth.oauth_refresh_token WHERE client_id = $1',
                [syncId]
              )
            ).rows[0].count
          // More than a second later: consent times are kept to the whole second
          await new Promise((resolve) => setTimeout(resolve, 1100))
          const again = await connect(oauthClient, request, syncId)
          expect(await countStored()).toBe(2)
          const stale = await refresh(client, leftover)
          expect(stale.status(), await stale.text()).toBe(400)
          expect(await oauthErrorOf(stale)).toBe('invalid_grant')
          expect(await countStored()).toBe(1)
          expect((await listDeals(client, again.accessToken, 4)).status()).toBe(200)
          const refreshed = await refresh(client, again)
          expect(refreshed.status(), await refreshed.text()).toBe(200)
        })

        await test.step('APP-AUTH-OAUTH-SERVER-067: an administrator removing an account ends its connections, and no access token any client holds for it is left stored', async () => {
          // Hélène administers the atelier; Yanis connected "Atelier Sync" for
          // AI, and signed in to "Atelier Agenda", which asked for his profile
          // only: an opaque access token stored, no refresh token
          const helene = {
            email: 'helene@atelier-nord.example',
            password: 'Helene-Admin-2026!',
            name: 'Hélène Roux',
          }
          await createAuthenticatedAdmin(helene)
          const agenda = await oauthClient.registerClient({
            clientName: 'Atelier Agenda',
            redirectUris: [LOOPBACK_CALLBACK],
            applicationType: 'native',
            tokenEndpointAuthMethod: 'client_secret_post',
          })
          const yanis = await createAuthenticatedMember({ email: 'yanis@atelier-nord.example' })
          const yanisSync = await connect(oauthClient, request, syncId)
          const pkce = await generatePkcePair()
          const { code } = await oauthClient.getAuthorizationCodeWithPkce({
            clientId: agenda.client_id,
            redirectUri: LOOPBACK_CALLBACK,
            scope: 'openid profile',
            codeChallenge: pkce.codeChallenge,
            codeChallengeMethod: 'S256',
          })
          const calendar = await oauthClient.exchangeCode({
            clientId: agenda.client_id,
            clientSecret: agenda.client_secret,
            code,
            redirectUri: LOOPBACK_CALLBACK,
            codeVerifier: pkce.codeVerifier,
          })
          const storedAgendaTokens = async (): Promise<number> =>
            (
              await executeQuery(
                'SELECT count(*)::int AS count FROM auth.oauth_access_token WHERE client_id = $1',
                [agenda.client_id]
              )
            ).rows[0].count
          expect(await storedAgendaTokens()).toBe(1)
          expect((await listDeals(client, yanisSync.accessToken, 5)).status()).toBe(200)

          // Hélène removes his account
          await signIn(helene)
          const removed = await request.post('/api/auth/admin/remove-user', {
            data: { userId: yanis.user.id },
          })
          expect(removed.status(), await removed.text()).toBe(200)

          // Both connections have ended, and nothing is left stored
          const refused = await refresh(client, yanisSync)
          expect(refused.status(), await refused.text()).toBe(400)
          expect(await oauthErrorOf(refused)).toBe('invalid_grant')
          expect((await listDeals(client, yanisSync.accessToken, 6)).status()).toBe(401)
          expect((await claimsFor(client, calendar.access_token)).status()).toBe(401)
          expect(await storedAgendaTokens()).toBe(0)
        })

        await test.step('APP-AUTH-OAUTH-SERVER-091: an administrator recording or changing a client with a name the route does not know stores nothing', async () => {
          await createAuthenticatedAdmin({ email: 'odile@atelier-nord.example' })
          await expectUnknownNameRecordsNoClient(request)
        })

        // "Atelier Planning", a calendar whose backend keeps its secret, signed
        // in to by Inès for her profile and to stay connected: an opaque access
        // token and an opaque refresh token, shared by the -068 and -069 steps
        const planning = await oauthClient.registerClient({
          clientName: 'Atelier Planning',
          redirectUris: [LOOPBACK_CALLBACK],
          applicationType: 'native',
          tokenEndpointAuthMethod: 'client_secret_post',
          grantTypes: ['authorization_code', 'refresh_token'],
        })
        const ines = await createAuthenticatedMember({ email: 'ines@atelier-nord.example' })
        const planningPkce = await generatePkcePair()
        const { code: planningCode } = await oauthClient.getAuthorizationCodeWithPkce({
          clientId: planning.client_id,
          redirectUri: LOOPBACK_CALLBACK,
          scope: 'openid email profile offline_access',
          codeChallenge: planningPkce.codeChallenge,
          codeChallengeMethod: 'S256',
        })
        const planner = await oauthClient.exchangeCode({
          clientId: planning.client_id,
          clientSecret: planning.client_secret,
          code: planningCode,
          redirectUri: LOOPBACK_CALLBACK,
          codeVerifier: planningPkce.codeVerifier,
        })

        await test.step('APP-AUTH-OAUTH-SERVER-068: an opaque access token whose stored row survived the end of its connection is answered at the claims endpoint as a request carrying no token, and reported inactive to a resource server introspecting it', async () => {
          expect(planner.access_token.split('.'), 'an opaque token').not.toHaveLength(3)
          expect((await claimsFor(client, planner.access_token)).status()).toBe(200)
          expect(
            await introspectAs(client, planning, planner.access_token, 'access_token')
          ).toMatchObject({ active: true, sub: ines.user.id })
          // Her consent is removed and none of its tokens, as an ending
          // that stopped part way leaves it
          await removeConsentLeavingTokens(executeQuery, planning.client_id)
          const stored = await executeQuery(
            'SELECT count(*)::int AS count FROM auth.oauth_access_token WHERE client_id = $1',
            [planning.client_id]
          )
          expect(stored.rows[0].count).toBe(1)
          const after = await claimsFor(client, planner.access_token)
          expect(after.status()).toBe(401)
          expect(after.status()).toBe((await client.get('/api/auth/oauth2/userinfo')).status())
          expect(await after.text()).not.toContain(ines.user.email)
          expect(
            await introspectAs(client, planning, planner.access_token, 'access_token')
          ).toEqual({ active: false })
        })

        await test.step('APP-AUTH-OAUTH-SERVER-069: a refresh token whose connection no longer stands is reported inactive to a resource server introspecting it, as the token endpoint refuses it', async () => {
          // The consent was removed at -068; the refresh token's row is still stored
          const stored = await executeQuery(
            'SELECT count(*)::int AS count FROM auth.oauth_refresh_token WHERE client_id = $1',
            [planning.client_id]
          )
          expect(stored.rows[0].count).toBe(1)
          expect(
            await introspectAs(client, planning, planner.refresh_token!, 'refresh_token')
          ).toEqual({ active: false })
          const refused = await client.post('/api/auth/oauth2/token', {
            form: {
              grant_type: 'refresh_token',
              refresh_token: planner.refresh_token!,
              client_id: planning.client_id,
              client_secret: planning.client_secret!,
            },
          })
          expect(refused.status(), await refused.text()).toBe(400)
          expect(await oauthErrorOf(refused)).toBe('invalid_grant')
        })

        await test.step('APP-AUTH-OAUTH-SERVER-057: a signed-out visitor to the connected apps page is sent to the sign-in page with a way back, and an app with no sign-in has no such page', async () => {
          const visit = await client.get(CONNECTED_APPS, { maxRedirects: 0 })
          expect(visit.status()).toBe(302)
          expect(visit.headers()['location'] ?? '').toContain('/login')
        })

        await test.step('APP-AUTH-OAUTH-SERVER-061: on SQLite, disconnecting a client refuses its refresh grant and its unexpired access token, as on PostgreSQL', async () => {
          // The one boot on the other engine: the consent time is compared in
          // each engine's own storage
          const liteServer = await startServerWithSchema(ATELIER_APP, {
            env: MCP_ON,
            databaseEngine: 'sqlite',
          })
          const liteClient = await playwright.request.newContext({ baseURL: liteServer.url })
          try {
            const liteId = await registerNativeClient(oauthClient, 'Atelier Sync')
            await createAuthenticatedMember({ email: 'margaux.lite@atelier-nord.example' })
            const lite = await connect(oauthClient, request, liteId)
            expect((await listDeals(liteClient, lite.accessToken, 1)).status()).toBe(200)
            const [liteRow] = await connectionsOf(request)
            const ended = await request.delete(`/api/account/connected-apps/${liteRow!.id}`)
            expect(ended.status(), await ended.text()).toBe(200)
            expect(await connectionsOf(request)).toEqual([])
            expect((await refresh(liteClient, lite)).status()).toBe(400)
            expect((await listDeals(liteClient, lite.accessToken, 2)).status()).toBe(401)
          } finally {
            await liteClient.dispose()
          }
        })

        const { frenchId } =
          await test.step('APP-AUTH-OAUTH-SERVER-058: the connected apps page speaks the app default language, French built in, an author rewords it under sovrium.oauthConnectedApps keys, and the consent screen links to it', async () => {
            await startServerWithSchema(
              {
                ...ATELIER_APP,
                languages: {
                  default: 'fr',
                  supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
                  translations: { fr: { 'sovrium.oauthConnectedApps.title': 'Mes applications' } },
                },
              },
              { env: MCP_ON, freshDatabase: true }
            )
            const frenchId = await registerNativeClient(oauthClient, 'Atelier Sync')
            await createAuthenticatedMember({ email: 'margaux.fr@atelier-nord.example' })
            await connect(oauthClient, request, frenchId)
            await page.goto(CONNECTED_APPS)
            await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
            await expect(
              rowOf(page, 'Atelier Sync').getByRole('button', { name: 'Déconnecter' })
            ).toBeVisible()
            await expect(page.getByRole('heading', { level: 1 })).toHaveText('Mes applications')
            await page.goto(`/oauth/consent?client_id=${frenchId}&scope=openid`)
            await expect(page.locator(`a[href="${CONNECTED_APPS}"]`)).toBeVisible()
            return { frenchId }
          })

        // -073 rides -058's boot: its one connection is the only grant on the instance.
        await test.step('APP-AUTH-OAUTH-SERVER-073: a client name stored longer than 100 characters is shown as its first 100 characters and an ellipsis on the consent screen, the connected apps page and the account API, and the console list of connected clients', async () => {
          const stored = `Atelier Sync ${'x'.repeat(4987)}`
          await executeQuery(`UPDATE auth.oauth_client SET name = $1 WHERE client_id = $2`, [
            stored,
            frenchId,
          ])
          const shown = `${stored.slice(0, 100)}…`
          const [connection] = await connectionsOf(request)
          expect(connection!.name).toBe(shown)
          await page.goto(CONNECTED_APPS)
          await expect(page.getByTestId('connected-app')).toHaveCount(1)
          const pageText = (await page.getByTestId('connected-app').textContent()) ?? ''
          expect(pageText).toContain(shown)
          expect(pageText).not.toContain(stored.slice(0, 101))
          const consentHtml = await (
            await request.get(
              `/oauth/consent?client_id=${encodeURIComponent(frenchId)}&scope=openid`
            )
          ).text()
          expect(consentHtml).toContain(shown)
          expect(consentHtml).not.toContain(stored.slice(0, 101))
          const helene = {
            email: 'helene.fr@atelier-nord.example',
            password: 'Helene-Admin-2026!',
            name: 'Hélène Roux',
          }
          await createAuthenticatedAdmin(helene)
          await signIn(helene)
          const listed = (await (await request.get('/api/admin/mcp/clients')).json()) as {
            readonly clients: ReadonlyArray<{ readonly name: string | null }>
          }
          expect(listed.clients.map((row) => row.name)).toEqual([shown])
        })

        // -053, -071 and -072 share one boot: a host serving metadata
        // documents, and registration open to every caller.
        const path = '/oauth/mcp-oauth-client-metadata'
        const longestName = `Claude ${'x'.repeat(200)}`.slice(0, 100)
        const served = await startMetadataDocumentHost('claude-client.test', {
          [path]: { document: claudeHostedDocument },
          '/oauth/too-long': { document: documentNamed(`${longestName}x`) },
          '/oauth/disguised': { document: documentNamed('Claude \u202Eexe.tnemyap') },
          '/oauth/longest': { document: documentNamed(longestName) },
        })
        try {
          await test.step('APP-AUTH-OAUTH-SERVER-053: a client identified by its metadata document is listed as identified by the host of its client id, never as verified', async () => {
            const claudeId = served.url(path)
            await startServerWithSchema(ATELIER_APP, {
              env: {
                ...MCP_ON,
                ...served.serverEnv,
                SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION: 'true',
              },
              freshDatabase: true,
            })
            await createAuthenticatedMember({ email: 'bastien@atelier-nord.example' })
            await page.route('https://claude.ai/**', (route) =>
              route.fulfill({ status: 200, contentType: 'text/html', body: '<p>callback</p>' })
            )
            const pkce = await generatePkcePair()
            const resource = await discoverMcpResourceIdentifier(request)
            await page.goto(
              authorizeLink({
                clientId: claudeId,
                redirectUri: CLAUDE_HOSTED_CALLBACK,
                codeChallenge: pkce.codeChallenge,
                resource,
              })
            )
            await page.locator('#oauth-consent-allow').click()
            await page.waitForURL((url) => url.href.startsWith(CLAUDE_HOSTED_CALLBACK))
            await oauthClient.exchangeCode({
              clientId: claudeId,
              code: new URL(page.url()).searchParams.get('code') ?? '',
              redirectUri: CLAUDE_HOSTED_CALLBACK,
              codeVerifier: pkce.codeVerifier,
              resource,
            })
            await page.goto(CONNECTED_APPS)
            const row = rowOf(page, 'Claude')
            await expect(row).toContainText('Identified by claude-client.test')
            await expect(row).not.toContainText(/verified/i)
            const [connection] = await connectionsOf(request)
            expect(connection).toMatchObject({
              identifiedBy: new URL(claudeId).host,
              redirectOrigin: null,
            })
          })

          await test.step('APP-AUTH-OAUTH-SERVER-071: registration refuses a client that says too much about itself, or says it in disguise, as invalid_client_metadata with nothing stored; a name of exactly 100 characters is stored and shown whole', async () => {
            const callback = 'http://127.0.0.1:33418/callback'
            const register = (metadata: Readonly<Record<string, unknown>>) =>
              request.post('/api/auth/oauth2/register', {
                headers: { 'Content-Type': 'application/json' },
                data: {
                  client_name: 'Atelier Sync',
                  redirect_uris: [callback],
                  application_type: 'native',
                  token_endpoint_auth_method: 'none',
                  ...metadata,
                },
              })
            const longest = `Atelier Sync ${'x'.repeat(200)}`.slice(0, 100)
            const before = await storedClientCount(executeQuery)
            const refused = [
              { client_name: `${longest}x` },
              { client_name: 'Atelier Sync \u202Eexe.tnemyap' },
              { client_name: 'Atelier Sync\nApproved by your administrator' },
              { redirect_uris: [`${callback}?pad=${'a'.repeat(2048)}`] },
              {
                redirect_uris: Array.from(
                  { length: 11 },
                  (_, i) => `http://127.0.0.1:${String(33_420 + i)}/callback`
                ),
              },
              { logo_uri: `https://sync.atelier-crm.example/logo.png?pad=${'a'.repeat(2048)}` },
            ]
            for (const metadata of refused) {
              const response = await register(metadata)
              expect(response.status(), JSON.stringify(metadata).slice(0, 80)).toBe(400)
              expect(await response.json()).toMatchObject({ error: 'invalid_client_metadata' })
            }
            expect(await storedClientCount(executeQuery)).toBe(before)
            const accepted = await register({ client_name: longest })
            expect(accepted.status(), await accepted.text()).toBe(201)
            const { client_id } = (await accepted.json()) as { readonly client_id: string }
            const consent = await request.get(
              `/oauth/consent?client_id=${encodeURIComponent(client_id)}&scope=openid`
            )
            expect(consent.status()).toBe(200)
            expect(await consent.text()).toContain(longest)
          })

          await test.step('APP-AUTH-OAUTH-SERVER-072: a metadata document whose client name is longer than 100 characters or holds a control or text-direction character is refused as invalid_client and no client is stored; a document naming itself with 100 characters is let in', async () => {
            for (const refusedPath of ['/oauth/too-long', '/oauth/disguised']) {
              const response = await openAuthorize(
                request,
                served.url(refusedPath),
                CLAUDE_HOSTED_CALLBACK
              )
              expect(response.status()).toBe(400)
              expect(response.headers()['location'] ?? '').not.toContain('claude.ai')
              expect(await response.json()).toMatchObject({ error: 'invalid_client' })
              expect(await storedClientCount(executeQuery, served.url(refusedPath))).toBe(0)
            }
            const accepted = await openAuthorize(
              request,
              served.url('/oauth/longest'),
              CLAUDE_HOSTED_CALLBACK
            )
            expect(accepted.status()).toBeGreaterThanOrEqual(300)
            expect(accepted.status()).toBeLessThan(400)
            const stored = await executeQuery(
              `SELECT name FROM auth.oauth_client WHERE client_id = $1`,
              [served.url('/oauth/longest')]
            )
            expect(stored.rows).toEqual([{ name: longestName }])
          })
        } finally {
          await served.close()
        }

        await test.step('APP-AUTH-OAUTH-SERVER-070: a client presenting only its client_id is refused 401 invalid_client at /introspect even when its stored row is marked public, with the same answer as an unknown client id, and learns nothing about the token', async () => {
          // Re-boot: a fresh app where Lucie's public desktop client holds her token
          await startServerWithSchema(
            { name: 'crm', auth: { strategies: [{ type: 'emailAndPassword' }] } },
            { freshDatabase: true }
          )
          const lucie = await createAuthenticatedUser({
            email: 'lucie.fontaine@example.com',
            password: 'SuperSecret123!',
            name: 'Lucie Fontaine',
          })
          const redirectUri = 'http://localhost:33418/cb-desktop'
          const { client_id } = await oauthClient.registerClient({
            clientName: 'Desk Notes',
            redirectUris: [redirectUri],
            applicationType: 'native',
            tokenEndpointAuthMethod: 'none',
          })
          const pkce = await generatePkcePair()
          const { code } = await oauthClient.getAuthorizationCodeWithPkce({
            clientId: client_id,
            redirectUri,
            scope: 'openid',
            codeChallenge: pkce.codeChallenge,
            codeChallengeMethod: 'S256',
          })
          const tokens = await oauthClient.exchangeCode({
            clientId: client_id,
            code,
            redirectUri,
            codeVerifier: pkce.codeVerifier,
          })
          await executeQuery('UPDATE auth.oauth_client SET public = true WHERE client_id = $1', [
            client_id,
          ])
          const introspect = (clientId: string) =>
            request.post('/api/auth/oauth2/introspect', {
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
              data: new URLSearchParams({
                token: tokens.access_token,
                client_id: clientId,
              }).toString(),
            })
          const known = await introspect(client_id)
          const unknown = await introspect('client-nobody-registered-4e1b')
          expect(known.status()).toBe(401)
          const knownBody = await known.text()
          expect((JSON.parse(knownBody) as { error?: string }).error).toBe('invalid_client')
          expect(unknown.status()).toBe(401)
          expect(knownBody).toBe(await unknown.text())
          expect(knownBody).not.toContain('active')
          expect(knownBody).not.toContain(lucie.user.id)
        })

        await test.step('APP-AUTH-OAUTH-SERVER-079: a read-only row names the tables the account may read and no automation, a read-and-change row everything it reaches', async () => {
          await startServerWithSchema(BAKERY_APP, { env: MCP_ON, freshDatabase: true })
          const readerId = await registerNativeClient(oauthClient, 'Fournil Lecture')
          const writerId = await registerNativeClient(oauthClient, 'Fournil Atelier')
          await createAuthenticatedMember({ email: 'louise@fournil-saint-jean.example' })
          await connect(oauthClient, request, readerId, { access: 'read' })
          await connect(oauthClient, request, writerId, { access: 'full' })
          const connections = await connectionsOf(request)
          const reader = connections.find((connection) => connection.name === 'Fournil Lecture')
          const writer = connections.find((connection) => connection.name === 'Fournil Atelier')
          expect(reader).toMatchObject({ access: 'read', tables: ['orders'], automations: [] })
          expect(writer).toMatchObject({ access: 'full', automations: ['send-weekly-digest'] })
          expect([...(writer?.tables ?? [])].sort()).toEqual(['orders', 'receipts'])
          await page.goto(CONNECTED_APPS)
          const readerRow = rowOf(page, 'Fournil Lecture')
          await expect(
            readerRow.getByTestId('connected-app-tables').getByRole('listitem')
          ).toHaveText(['orders'])
          await expect(readerRow.getByTestId('connected-app-automations')).toHaveCount(0)
          const writerRow = rowOf(page, 'Fournil Atelier')
          await expect(
            writerRow.getByTestId('connected-app-tables').getByRole('listitem')
          ).toHaveText(['orders', 'receipts'])
          await expect(
            writerRow.getByTestId('connected-app-automations').getByRole('listitem')
          ).toHaveText(['send-weekly-digest'])
          await expect(page.locator('body')).not.toContainText('purge-archive')
        })

        await test.step('APP-AUTH-OAUTH-SERVER-080: with MCP on over the stdio transport, no AI tool is served over HTTP and a connection row names no table and no automation, on the page and in the account API', async () => {
          await startServerWithSchema(BAKERY_APP, {
            env: { MCP_ENABLED: 'true', MCP_TRANSPORT: 'stdio' },
            freshDatabase: true,
          })
          const clientId = await registerNativeClient(oauthClient, 'Fournil Atelier')
          await createAuthenticatedMember({ email: 'louise@fournil-saint-jean.example' })
          const connector = await connect(oauthClient, request, clientId, { resource: 'none' })
          const toolCall = await request.post('/mcp', {
            headers: buildMcpRequestHeaders('tools/list', {}, connector.accessToken),
            data: buildMcpRequestBody(1, 'tools/list', {}),
          })
          expect(toolCall.status()).toBe(404)
          const connections = await connectionsOf(request)
          expect(connections).toHaveLength(1)
          expect(connections[0]).toMatchObject({ name: 'Fournil Atelier', role: 'member' })
          expect(connections[0]).toMatchObject({ tables: [], automations: [] })
          await page.goto(CONNECTED_APPS)
          const row = rowOf(page, 'Fournil Atelier')
          await expect(row).toContainText('member')
          await expect(row.getByTestId('connected-app-tables')).toHaveCount(0)
          await expect(row.getByTestId('connected-app-automations')).toHaveCount(0)
          await expect(page.locator('body')).not.toContainText('send-weekly-digest')
        })

        await test.step('APP-AUTH-OAUTH-SERVER-082: signing out of her other devices ends every client connection the person gave, as changing her password with the same choice does, and keeps her API keys working', async () => {
          const keyed = await startServerWithSchema(
            { ...ATELIER_APP, auth: { ...ATELIER_APP.auth, apiKeys: true } },
            { env: MCP_ON, freshDatabase: true }
          )
          const clientId = await registerNativeClient(oauthClient, 'Atelier Sync')
          await createAuthenticatedMember({
            email: 'margaux@atelier-nord.example',
            password: 'Atelier-Nord-2026!',
            name: 'Margaux Petit',
          })
          const synced = await connect(oauthClient, request, clientId)
          const minted = await request.post('/api/auth/api-key/create', {
            data: { name: 'Weekly report' },
          })
          expect(minted.status()).toBe(200)
          const { key } = (await minted.json()) as { key: string }
          const bare = await playwright.request.newContext({ baseURL: keyed.url })
          try {
            expect((await listDeals(bare, synced.accessToken, 1)).status()).toBe(200)
            const signedOut = await request.post('/api/auth/revoke-other-sessions', { data: {} })
            expect(signedOut.status()).toBe(200)
            expect(await connectionsOf(request)).toEqual([])
            const refused = await refresh(bare, synced)
            expect(refused.status()).toBe(400)
            expect(await oauthErrorOf(refused)).toBe('invalid_grant')
            expect((await listDeals(bare, synced.accessToken, 2)).status()).toBe(401)
            expect(
              (
                await bare.get('/api/tables/deals/records', { headers: { 'x-api-key': key } })
              ).status()
            ).toBe(200)
          } finally {
            await bare.dispose()
          }
        })
      } finally {
        await client.dispose()
      }
    }
  )
})
