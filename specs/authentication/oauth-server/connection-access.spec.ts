/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { asBearer, discoverMcpResourceIdentifier } from '@/specs/fixtures/mcp'
import { generatePkcePair, type OAuthTestHelper } from '@/specs/fixtures/oauth'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for what a connection may do: read only, or read and change
 *
 * Source: src/presentation/api/auth/ (the consent screen and the connected apps
 * page) and src/presentation/api/mcp/ (the read-only rule API keys already use)
 * Story: docs/user-stories/as-developer/authentication/oauth-server/connection-access.md
 * Decision: DEC-1729
 *
 * A person connecting an AI client chooses, on the consent screen, whether it
 * may only read or may also change what her account can. The choice belongs
 * to the connection, not to a token: the MCP endpoint reads it on every call,
 * so it holds across a refresh and a change on the connected apps page takes
 * effect on the client's next call, with the token it already holds.
 *
 * Only registered native clients are used, so no metadata-document host is
 * needed and the file runs in-process.
 */

test.use({ serverMode: 'inprocess' })

/** The loopback callback a registered native client listens on; `page.route` answers it. */
const LOOPBACK_CALLBACK = 'http://localhost:33418/callback'

/**
 * An atelier's quote desk: members list, read, create and update deals, and
 * only an administrator deletes one. Viewers may only read deals. No key in
 * the config speaks of AI: a connection reaches what its account may do.
 */
const ATELIER_APP = {
  name: 'atelier',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'deals',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'amount', type: 'decimal' as const },
      ],
      permissions: {
        read: ['admin', 'member', 'viewer'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin'],
      },
    },
  ],
}

const MCP_ON = { MCP_ENABLED: 'true' }

/** The deal tools that change nothing, and the ones that change something. */
const READ_TOOLS = ['atelier_deals_list', 'atelier_deals_read'] as const
const CHANGE_TOOLS = ['atelier_deals_create', 'atelier_deals_update'] as const

/**
 * The same quote desk where only an administrator changes a deal, but a
 * member may start the manual automation "mark-won": no table tool lets a
 * member change anything, the automation does.
 */
const AUTOMATION_DESK_APP = {
  name: 'atelier',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'deals',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'stage', type: 'single-line-text' as const },
      ],
      permissions: {
        read: ['admin', 'member', 'viewer'],
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
      },
    },
  ],
  automations: [
    {
      name: 'mark-won',
      trigger: { type: 'manual' as const, requiredRole: 'member' },
      permissions: { trigger: ['admin', 'member'] },
      actions: [
        {
          name: 'remember_win',
          type: 'state' as const,
          operator: 'set' as const,
          props: { key: 'last_won_deal', value: 'DV-2026-0142' },
        },
      ],
    },
  ],
}

/** The automation tool the automation desk offers a member who may start it. */
const MARK_WON_TOOL = 'atelier_automation_mark-won'

/** What a connected client keeps between calls. */
interface Connector {
  readonly clientId: string
  readonly resource: string
  readonly accessToken: string
  readonly refreshToken: string
}

/** Register a native desktop client, as an administrator does. */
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

/** The authorize link the client hands the person's browser, asking to stay connected. */
const authorizeLink = (
  clientId: string,
  codeChallenge: string,
  resource: string,
  asked: Readonly<Record<string, string>> = {}
): string =>
  `/api/auth/oauth2/authorize?${new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: LOOPBACK_CALLBACK,
    scope: 'openid offline_access',
    state: 'access-choice-state',
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    resource,
    ...asked,
  }).toString()}`

/** The access choice on the consent screen, by the names a person reads. */
const accessChoice = (page: Page) => ({
  readOnly: page.getByRole('radio', { name: 'Read only' }),
  readAndChange: page.getByRole('radio', { name: 'Read and change' }),
})

/**
 * Open the consent screen for `clientId` as the person signed in on `page`,
 * let `choose` act on it, click Allow, and trade the code for tokens.
 */
/** The browser, the request context and the OAuth helper a connection drives. */
interface Person {
  readonly page: Page
  readonly request: APIRequestContext
  readonly oauthClient: OAuthTestHelper
}

const connectThroughScreen = async (
  { page, request, oauthClient }: Person,
  clientId: string,
  choose: (page: Page) => Promise<void>
): Promise<Connector> => {
  await page.route('http://localhost:33418/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<p>callback reached</p>' })
  )
  const pkce = await generatePkcePair()
  const resource = await discoverMcpResourceIdentifier(request)
  await page.goto(authorizeLink(clientId, pkce.codeChallenge, resource))
  await expect(page).toHaveURL(/\/oauth\/consent\?/)
  await choose(page)
  await page.locator('#oauth-consent-allow').click()
  await page.waitForURL((url) => url.href.startsWith(LOOPBACK_CALLBACK))
  const code = new URL(page.url()).searchParams.get('code') ?? ''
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

/** Connect through the library's consent endpoint, which carries no access choice. */
const connectWithoutChoice = async (
  request: APIRequestContext,
  oauthClient: OAuthTestHelper,
  clientId: string
): Promise<Connector> => {
  const pkce = await generatePkcePair()
  const resource = await discoverMcpResourceIdentifier(request)
  const { code } = await oauthClient.getAuthorizationCodeWithPkce({
    clientId,
    redirectUri: LOOPBACK_CALLBACK,
    scope: 'openid offline_access',
    codeChallenge: pkce.codeChallenge,
    codeChallengeMethod: 'S256',
    resource,
    access: null,
  })
  const tokens = await oauthClient.exchangeCode({
    clientId,
    code,
    redirectUri: LOOPBACK_CALLBACK,
    codeVerifier: pkce.codeVerifier,
    resource,
  })
  return {
    clientId,
    resource,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token!,
  }
}

/** The deal tools `tools/list` offers `token`. */
const dealToolsFor = async (
  mcpClient: {
    connect: (transport: 'http', token: ReturnType<typeof asBearer>) => Promise<void>
    listTools: () => Promise<{ readonly tools: ReadonlyArray<{ readonly name: string }> }>
  },
  token: string
): Promise<readonly string[]> => {
  await mcpClient.connect('http', asBearer(token))
  return (await mcpClient.listTools()).tools
    .map((tool) => tool.name)
    .filter((name) => name.startsWith('atelier_deals_'))
    .toSorted()
}

/** The automation tools `tools/list` offers `token`. */
const automationToolsFor = async (
  mcpClient: Parameters<typeof dealToolsFor>[0],
  token: string
): Promise<readonly string[]> => {
  await mcpClient.connect('http', asBearer(token))
  return (await mcpClient.listTools()).tools
    .map((tool) => tool.name)
    .filter((name) => name.startsWith('atelier_automation_'))
    .toSorted()
}

/** The id of the caller's own consent for `clientId`, as the library's list read answers it. */
const ownConsentId = async (request: APIRequestContext, clientId: string): Promise<string> => {
  const listed = await request.get('/api/auth/oauth2/get-consents')
  expect(listed.status(), await listed.text()).toBe(200)
  const consent = (
    (await listed.json()) as ReadonlyArray<{ readonly id: string; readonly clientId: string }>
  ).find((row) => row.clientId === clientId)
  expect(consent, 'the library lists the caller’s consent').toBeDefined()
  return consent!.id
}

/** The JSON-RPC error code of a `tools/call` answer; `undefined` when it succeeded. */
const errorCodeOf = (answer: unknown): number | undefined =>
  (answer as { readonly error?: { readonly code?: number } }).error?.code

/** The caller's connections, as the account API answers them. */
const connectionsOf = async (request: APIRequestContext) => {
  const response = await request.get('/api/account/connected-apps')
  expect(response.status(), await response.text()).toBe(200)
  return (
    (await response.json()) as { readonly connections: ReadonlyArray<Record<string, unknown>> }
  ).connections
}

/** The row the connected apps page draws for the client named `name`. */
const rowOf = (page: Page, name: string) =>
  page.getByTestId('connected-app').filter({ hasText: name })

/** Trade the connector's refresh token for a new access token, as a public client. */
const refreshed = async (client: APIRequestContext, connector: Connector): Promise<string> => {
  const response = await client.post('/api/auth/oauth2/token', {
    form: {
      grant_type: 'refresh_token',
      refresh_token: connector.refreshToken,
      client_id: connector.clientId,
      resource: connector.resource,
    },
  })
  expect(response.status(), await response.text()).toBe(200)
  return ((await response.json()) as { readonly access_token: string }).access_token
}

/** -014: a consent, or a change of a connection, is read whole or refused. */
const expectUnknownConsentNameRefused = async (
  request: APIRequestContext,
  oauthClient: OAuthTestHelper
): Promise<void> => {
  const clientId = await registerNativeClient(oauthClient, 'Atelier Sync')
  const resource = await discoverMcpResourceIdentifier(request)
  const { codeChallenge, codeVerifier } = await generatePkcePair()
  // The client asks for all it may: to stay connected, the console, and her name.
  const wanted = {
    scope: 'openid profile offline_access console',
    claims: '{"userinfo":{"name":null}}',
  }
  const consentAsked = async (): Promise<string> => {
    const asked = await request.get(authorizeLink(clientId, codeChallenge, resource, wanted))
    const location = new URL(asked.headers()['location'] ?? '', 'http://localhost')
    expect(location.pathname, 'the consent screen is asked for').toBe('/oauth/consent')
    return location.search.slice(1)
  }
  const consent = async (answer: Readonly<Record<string, unknown>>) =>
    request.post('/api/auth/oauth2/consent', {
      data: {
        accept: true,
        oauth_query: await consentAsked(),
        ...answer,
      },
    })

  // WHEN: her Allow holds a name the endpoint does not know
  const refused = {
    'a misspelt access': ['acces', { acces: 'read' }],
    'a misspelt list of scopes': ['scopes', { access: 'read', scopes: 'openid' }],
    'a misspelt organisation': ['organisation', { access: 'full', organisation: 'org_7f2c' }],
    'a limit a connection has not': ['tables', { access: 'full', tables: ['deals'] }],
  } as const
  for (const [why, [name, answer]] of Object.entries(refused)) {
    const response = await consent(answer)

    // THEN: she is told which name, with 400, and no code is sent
    const text = await response.text()
    expect(response.status(), `${why}: ${text}`).toBe(400)
    expect(JSON.parse(text), why).toMatchObject({ error: 'invalid_request' })
    expect(text, why).toContain(name)
    expect(text, why).not.toContain('code=')
  }

  // AND: nothing is connected to her account
  expect(await connectionsOf(request)).toEqual([])

  // WHEN: her Allow holds every name the endpoint has, and gives less than the client asked for
  const allowed = await consent({
    access: 'read',
    scope: 'openid profile',
    claims: JSON.parse(wanted.claims) as unknown,
    organization: null,
  })

  // THEN: the client has its code, and its token carries what she gave and nothing it asked beside
  const answered = await allowed.text()
  expect(allowed.status(), answered).toBe(200)
  const { url } = JSON.parse(answered) as { readonly url: string }
  const tokens = await oauthClient.exchangeCode({
    clientId,
    code: new URL(url).searchParams.get('code') ?? '',
    redirectUri: LOOPBACK_CALLBACK,
    codeVerifier,
    resource,
  })
  expect(tokens.scope).toBe('openid profile')
  expect(tokens.refresh_token, 'it may not stay connected').toBeUndefined()

  // AND: it may read
  const [connection] = await connectionsOf(request)
  expect(connection).toMatchObject({ name: 'Atelier Sync', access: 'read' })

  // WHEN: she changes what it may do, naming a limit the account API does not know
  const own = `/api/account/connected-apps/${String(connection!['id'])}`
  const widened = await request.patch(own, { data: { access: 'full', tables: ['deals'] } })

  // THEN: she gets 400, and the client still only reads
  expect(widened.status(), await widened.text()).toBe(400)
  expect((await connectionsOf(request))[0]!['access']).toBe('read')

  // AND: the same change without that name is made
  expect((await request.patch(own, { data: { access: 'full' } })).status()).toBe(200)
  expect((await connectionsOf(request))[0]!['access']).toBe('full')
}

test.describe('US-AUTH-OAUTH-SERVER-CONNECTION-ACCESS: Choose whether a connected AI client may change anything', () => {
  test(
    'APP-AUTH-OAUTH-SERVER-ACCESS-001: the consent screen asks whether the client may read only or read and change, read only chosen to start with, and a read-only connection is offered and may call only the tools that change nothing',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
      mcpClient,
    }) => {
      // GIVEN: the quote desk with MCP on, the desktop client "Atelier Sync",
      // and Margaux, a member, signed in
      await startServerWithSchema(ATELIER_APP, { env: MCP_ON })
      const clientId = await registerNativeClient(oauthClient, 'Atelier Sync')
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })

      // WHEN: she connects it and leaves the access choice as it starts
      const connector = await connectThroughScreen(
        { page, request, oauthClient },
        clientId,
        async (screen) => {
          // THEN: the screen asks what the client may do, read only checked
          const choice = accessChoice(screen)
          await expect(screen.getByRole('radiogroup', { name: /Atelier Sync/ })).toBeVisible()
          await expect(choice.readOnly).toBeChecked()
          await expect(choice.readAndChange).not.toBeChecked()
        }
      )

      // THEN: the client is offered the deal tools that change nothing, and no other
      expect(await dealToolsFor(mcpClient, connector.accessToken)).toEqual(
        [...READ_TOOLS].toSorted()
      )

      // AND: calling a tool that changes something by name answers exactly as a
      // tool the server does not have, and no deal is written
      const refused = await mcpClient.callToolRaw('atelier_deals_create', {
        title: 'Restoration of a Louis XV armchair',
      })
      const unknown = await mcpClient.callToolRaw('atelier_deals_archive', {})
      expect(errorCodeOf(refused), JSON.stringify(refused)).toBeDefined()
      expect(errorCodeOf(refused)).toBe(errorCodeOf(unknown))
      const listed = await mcpClient.callTool('atelier_deals_list', {})
      expect(JSON.stringify(listed)).not.toContain('Louis XV')
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-ACCESS-002: a person who chooses read and change connects a client that is offered and may call the tools that change what her account can change',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
      mcpClient,
    }) => {
      // GIVEN: the quote desk with MCP on, "Atelier Sync", and Margaux signed in
      await startServerWithSchema(ATELIER_APP, { env: MCP_ON })
      const clientId = await registerNativeClient(oauthClient, 'Atelier Sync')
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })

      // WHEN: she chooses "Read and change" on the consent screen and allows
      const connector = await connectThroughScreen(
        { page, request, oauthClient },
        clientId,
        (screen) => accessChoice(screen).readAndChange.check()
      )

      // THEN: the client is offered every deal tool her role reaches
      expect(await dealToolsFor(mcpClient, connector.accessToken)).toEqual(
        [...READ_TOOLS, ...CHANGE_TOOLS].toSorted()
      )

      // AND: it creates a deal, which the records API then lists
      const created = await mcpClient.callTool('atelier_deals_create', {
        title: 'Gilding of a mirror frame',
        amount: 1250,
      })
      expect(created.isError ?? false, JSON.stringify(created)).toBe(false)
      const records = await request.get('/api/tables/deals/records')
      expect(await records.text()).toContain('Gilding of a mirror frame')
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-ACCESS-003: a read-only connection stays read only after the client refreshes its token, and a connection that may change stays so',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      request,
      playwright,
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
      mcpClient,
    }) => {
      // GIVEN: Margaux connected "Atelier Sync" read only and "Atelier Desk" to read and change
      const server = await startServerWithSchema(ATELIER_APP, { env: MCP_ON })
      const syncId = await registerNativeClient(oauthClient, 'Atelier Sync')
      const deskId = await registerNativeClient(oauthClient, 'Atelier Desk')
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      const sync = await connectThroughScreen(
        { page, request, oauthClient },
        syncId,
        async () => {}
      )
      const desk = await connectThroughScreen({ page, request, oauthClient }, deskId, (screen) =>
        accessChoice(screen).readAndChange.check()
      )
      const client = await playwright.request.newContext({ baseURL: server.url })
      try {
        // WHEN: each client trades its refresh token for a new access token,
        // carrying no cookie of hers
        const syncToken = await refreshed(client, sync)
        const deskToken = await refreshed(client, desk)

        // THEN: the read-only connection's new token is still offered only the
        // tools that change nothing
        expect(await dealToolsFor(mcpClient, syncToken)).toEqual([...READ_TOOLS].toSorted())
        const refused = await mcpClient.callToolRaw('atelier_deals_create', { title: 'Re-caning' })
        expect(errorCodeOf(refused), JSON.stringify(refused)).toBeDefined()

        // AND: the other connection's new token still changes what she can
        expect(await dealToolsFor(mcpClient, deskToken)).toEqual(
          [...READ_TOOLS, ...CHANGE_TOOLS].toSorted()
        )
      } finally {
        await client.dispose()
      }
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-ACCESS-004: the connected apps page, the account API and the operator list each say whether a connection may read only or read and change',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      oauthClient,
    }) => {
      // GIVEN: Margaux connected "Atelier Sync" read only and "Atelier Desk" to read and change
      await startServerWithSchema(ATELIER_APP, { env: MCP_ON })
      const syncId = await registerNativeClient(oauthClient, 'Atelier Sync')
      const deskId = await registerNativeClient(oauthClient, 'Atelier Desk')
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      await connectThroughScreen({ page, request, oauthClient }, syncId, async () => {})
      await connectThroughScreen({ page, request, oauthClient }, deskId, (screen) =>
        accessChoice(screen).readAndChange.check()
      )

      // WHEN: she opens the connected apps page
      await page.goto('/oauth/connected-apps')

      // THEN: each row says what its client may do
      await expect(rowOf(page, 'Atelier Sync').getByTestId('connected-app-access')).toHaveText(
        'Read only'
      )
      await expect(rowOf(page, 'Atelier Desk').getByTestId('connected-app-access')).toHaveText(
        'Read and change'
      )

      // AND: the account API says the same, as `read` and `full`, the words
      // an API key's scope uses
      const byName = Object.fromEntries(
        (await connectionsOf(request)).map((row) => [row['name'], row['access']])
      )
      expect(byName).toEqual({ 'Atelier Sync': 'read', 'Atelier Desk': 'full' })

      // AND: the operator's list of connected clients says it for her grants
      await createAuthenticatedAdmin({ email: 'direction@atelier-nord.example' })
      const operator = await request.get('/api/admin/mcp/clients')
      expect(operator.status(), await operator.text()).toBe(200)
      const grants = (
        (await operator.json()) as {
          readonly clients: ReadonlyArray<{
            readonly name: string | null
            readonly access?: unknown
            readonly account: { readonly email: string }
          }>
        }
      ).clients.filter((grant) => grant.account.email === 'margaux@atelier-nord.example')
      expect(Object.fromEntries(grants.map((grant) => [grant.name, grant.access]))).toEqual({
        'Atelier Sync': 'read',
        'Atelier Desk': 'full',
      })
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-ACCESS-005: a person changes what a connection may do on the connected apps page, without reconnecting, and the client sees the change on its next call with the token it holds',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
      mcpClient,
    }) => {
      // GIVEN: Margaux connected "Atelier Sync" read only
      await startServerWithSchema(ATELIER_APP, { env: MCP_ON })
      const clientId = await registerNativeClient(oauthClient, 'Atelier Sync')
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      const connector = await connectThroughScreen(
        { page, request, oauthClient },
        clientId,
        async () => {}
      )
      expect(await dealToolsFor(mcpClient, connector.accessToken)).toEqual(
        [...READ_TOOLS].toSorted()
      )

      // WHEN: on the connected apps page she lets it read and change, and
      // confirms the question the page asks before widening it
      await page.goto('/oauth/connected-apps')
      const row = rowOf(page, 'Atelier Sync')
      await row.getByRole('button', { name: 'Change access' }).click()
      await page.getByRole('menuitemradio', { name: 'Read and change' }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: 'Allow changes' }).click()

      // THEN: the row says so, and the same access token is now offered the
      // tools that change something
      await expect(row.getByTestId('connected-app-access')).toHaveText('Read and change')
      expect(await dealToolsFor(mcpClient, connector.accessToken)).toEqual(
        [...READ_TOOLS, ...CHANGE_TOOLS].toSorted()
      )

      // WHEN: she makes it read only again: narrowing asks nothing
      await row.getByRole('button', { name: 'Change access' }).click()
      await page.getByRole('menuitemradio', { name: 'Read only' }).click()

      // THEN: the row says so, and the next call with that token may no longer change
      await expect(row.getByTestId('connected-app-access')).toHaveText('Read only')
      expect(await dealToolsFor(mcpClient, connector.accessToken)).toEqual(
        [...READ_TOOLS].toSorted()
      )
      const refused = await mcpClient.callToolRaw('atelier_deals_create', { title: 'Re-caning' })
      expect(errorCodeOf(refused), JSON.stringify(refused)).toBeDefined()

      // AND: the connection was never ended: no new consent, the same row
      expect((await connectionsOf(request)).map((entry) => entry['name'])).toEqual(['Atelier Sync'])
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-ACCESS-006: the account API changes what one of the caller’s connections may do, refuses a value it does not know, and answers another person’s connection or an unknown id with the same 404',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      request,
      playwright,
      startServerWithSchema,
      createAuthenticatedMember,
      signIn,
      oauthClient,
      mcpClient,
    }) => {
      // GIVEN: Margaux connected "Atelier Sync" read only, and Bastien, another
      // member, connected "Atelier Desk" read only. A connection's id is its
      // client's, unique among one person's connections, so Bastien's is one
      // Margaux does not hold.
      const server = await startServerWithSchema(ATELIER_APP, { env: MCP_ON })
      const clientId = await registerNativeClient(oauthClient, 'Atelier Sync')
      const deskId = await registerNativeClient(oauthClient, 'Atelier Desk')
      await createAuthenticatedMember({
        email: 'bastien@atelier-nord.example',
        password: 'Bastien-Workshop-2026!',
      })
      const bastien = await connectThroughScreen(
        { page, request, oauthClient },
        deskId,
        async () => {}
      )
      const [bastienRow] = await connectionsOf(request)
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      await connectThroughScreen({ page, request, oauthClient }, clientId, async () => {})
      const [margauxRow] = await connectionsOf(request)
      const own = `/api/account/connected-apps/${String(margauxRow!['id'])}`

      // WHEN: Margaux lets her connection read and change through the API
      const widened = await request.patch(own, { data: { access: 'full' } })

      // THEN: the answer is the row, saying so
      expect(widened.status(), await widened.text()).toBe(200)
      expect(await widened.json()).toMatchObject({ name: 'Atelier Sync', access: 'full' })

      // AND: a value the API does not know is refused, and changes nothing
      const unknownValue = await request.patch(own, { data: { access: 'admin' } })
      expect(unknownValue.status()).toBe(400)
      expect((await connectionsOf(request))[0]!['access']).toBe('full')

      // AND: Bastien's connection, and an id nobody holds, answer the same 404
      const others = await request.patch(
        `/api/account/connected-apps/${String(bastienRow!['id'])}`,
        { data: { access: 'full' } }
      )
      const nobody = await request.patch('/api/account/connected-apps/connection-of-nobody', {
        data: { access: 'full' },
      })
      expect(others.status()).toBe(404)
      expect(nobody.status()).toBe(404)
      expect(await others.text()).toBe(await nobody.text())

      // AND: Bastien's client still may not change anything
      expect(await dealToolsFor(mcpClient, bastien.accessToken)).toEqual([...READ_TOOLS].toSorted())

      // AND: a caller with no session is answered 401
      const anonymous = await playwright.request.newContext({ baseURL: server.url })
      try {
        expect((await anonymous.patch(own, { data: { access: 'read' } })).status()).toBe(401)
      } finally {
        await anonymous.dispose()
      }
      await signIn({ email: 'bastien@atelier-nord.example', password: 'Bastien-Workshop-2026!' })
      expect((await connectionsOf(request))[0]!['access']).toBe('read')
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-ACCESS-007: an account the AI tools let change nothing is asked no question, its connection is read only, and it stays read only when the account is later allowed to change',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedViewer,
      oauthClient,
      mcpClient,
      executeQuery,
    }) => {
      // GIVEN: the quote desk with MCP on, and Ines, a viewer, who may read deals and change none
      await startServerWithSchema(ATELIER_APP, { env: MCP_ON })
      const clientId = await registerNativeClient(oauthClient, 'Atelier Sync')
      const ines = await createAuthenticatedViewer({ email: 'ines@atelier-nord.example' })

      // WHEN: she opens the consent screen
      const connector = await connectThroughScreen(
        { page, request, oauthClient },
        clientId,
        async (screen) => {
          // THEN: no choice is offered, and the screen says the client will only read
          await expect(screen.getByRole('radio')).toHaveCount(0)
          await expect(screen.getByTestId('oauth-consent-access')).toHaveText(/read only/i)
        }
      )

      // AND: the connection is read only
      expect((await connectionsOf(request))[0]!['access']).toBe('read')
      expect(await dealToolsFor(mcpClient, connector.accessToken)).toEqual(
        [...READ_TOOLS].toSorted()
      )

      // WHEN: an administrator makes her a member
      await executeQuery(`UPDATE auth.user SET role = 'member' WHERE id = $1`, [ines.user.id])

      // THEN: the connection she made still changes nothing until she says otherwise
      expect(await dealToolsFor(mcpClient, connector.accessToken)).toEqual(
        [...READ_TOOLS].toSorted()
      )
      expect((await connectionsOf(request))[0]!['access']).toBe('read')
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-ACCESS-008: a new consent that reaches the server with no valid choice is recorded read only, and a consent left holding no choice at all, as an Allow interrupted after the sign-in library wrote it leaves one, also reads only',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
      mcpClient,
      executeQuery,
    }) => {
      // GIVEN: the quote desk with MCP on, and Margaux, a member, signed in
      await startServerWithSchema(ATELIER_APP, { env: MCP_ON })
      const clientId = await registerNativeClient(oauthClient, 'Atelier Sync')
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })

      // WHEN: her Allow reaches the server with no access choice in it (a tab
      // opened before the choice existed, or a hand-made request)
      const connector = await connectWithoutChoice(request, oauthClient, clientId)

      // THEN: the connection is recorded read only, the screen's own starting
      // choice, and is offered only the tools that change nothing
      expect((await connectionsOf(request))[0]!['access']).toBe('read')
      expect(await dealToolsFor(mcpClient, connector.accessToken)).toEqual(
        [...READ_TOOLS].toSorted()
      )

      // AND WHEN: the consent holds no choice at all, as one does when the
      // library wrote it and the Allow failed before the engine recorded the
      // choice (connections made before the choice existed are given "read and
      // change" by the upgrade itself: MIGRATION-POPULATED-UPGRADE-004)
      await executeQuery(`UPDATE auth.oauth_consent SET access = NULL WHERE client_id = $1`, [
        clientId,
      ])

      // THEN: it reads only, the safe answer, with the same token
      expect((await connectionsOf(request))[0]!['access']).toBe('read')
      expect(await dealToolsFor(mcpClient, connector.accessToken)).toEqual(
        [...READ_TOOLS].toSorted()
      )
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-ACCESS-010: the consent screen’s sentence about what the client reaches names where it acts and never what it may do, so with read only chosen to start with nothing above the choice says the client will change anything',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember, oauthClient }) => {
      // GIVEN: the quote desk with MCP on, "Atelier Sync" registered, and
      // Margaux, a member who may change deals, signed in
      await startServerWithSchema(ATELIER_APP, { env: MCP_ON })
      const clientId = await registerNativeClient(oauthClient, 'Atelier Sync')
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })

      // WHEN: she opens the consent screen
      await page.goto(`/oauth/consent?client_id=${clientId}`)

      // THEN: read only is chosen, and the sentence between her account line
      // and the choice names the tables but claims no power to change them:
      // only the choice says what the client may do
      await expect(accessChoice(page).readOnly).toBeChecked()
      const reachSentence = page
        .getByTestId('oauth-consent-account')
        .locator('xpath=following-sibling::p')
        .first()
      await expect(reachSentence).toBeVisible()
      await expect(reachSentence).not.toContainText(/\b(chang|delet|creat|edit|writ)/i)
      await expect(page.getByTestId('oauth-consent-tables')).toContainText('deals')
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-ACCESS-009: the sign-in library’s own endpoints that delete or change a consent answer 404, its read of the caller’s consents still answers, and the connection keeps working',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
      mcpClient,
    }) => {
      // GIVEN: Margaux connected "Atelier Sync"
      await startServerWithSchema(ATELIER_APP, { env: MCP_ON })
      const clientId = await registerNativeClient(oauthClient, 'Atelier Sync')
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      const connector = await connectWithoutChoice(request, oauthClient, clientId)

      // AND: the library's read of her consents still lists it
      const listed = await request.get('/api/auth/oauth2/get-consents')
      expect(listed.status(), await listed.text()).toBe(200)
      const consent = (
        (await listed.json()) as ReadonlyArray<{
          readonly id: string
          readonly clientId: string
        }>
      ).find((row) => row.clientId === clientId)
      expect(consent, 'the library lists her consent').toBeDefined()

      // WHEN: she calls the library's own endpoints to delete or change it
      const deleted = await request.post('/api/auth/oauth2/delete-consent', {
        data: { id: consent!.id },
      })
      const updated = await request.post('/api/auth/oauth2/update-consent', {
        data: { id: consent!.id, update: { scopes: ['openid'] } },
      })
      const nowhere = await request.post('/api/auth/oauth2/no-such-endpoint', { data: {} })

      // THEN: both answer as an address the server does not have
      expect(deleted.status()).toBe(404)
      expect(updated.status()).toBe(404)
      expect(await deleted.text()).toBe(await nowhere.text())

      // AND: the connection was not touched: still listed, still working
      expect((await connectionsOf(request)).map((row) => row['name'])).toEqual(['Atelier Sync'])
      expect(await dealToolsFor(mcpClient, connector.accessToken)).toContain('atelier_deals_list')
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-ACCESS-011: an account whose only way to change something through the AI tools is a manual automation, not a table tool, is asked what the client may do, and a read-only connection is not offered that automation',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
      mcpClient,
    }) => {
      // GIVEN: the quote desk where a member may only read deals, but may start
      // the manual automation "mark-won", and Margaux, a member, signed in
      await startServerWithSchema(AUTOMATION_DESK_APP, { env: MCP_ON })
      const syncId = await registerNativeClient(oauthClient, 'Atelier Sync')
      const deskId = await registerNativeClient(oauthClient, 'Atelier Desk')
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })

      // WHEN: she opens the consent screen for "Atelier Sync"
      const sync = await connectThroughScreen(
        { page, request, oauthClient },
        syncId,
        async (screen) => {
          // THEN: she is asked, read only chosen to start with, because the
          // automation changes something even though no deal table tool does
          await expect(accessChoice(screen).readOnly).toBeChecked()
          await expect(accessChoice(screen).readAndChange).toBeVisible()
        }
      )

      // AND: the read-only connection is recorded read only and is not offered the automation
      expect((await connectionsOf(request))[0]!['access']).toBe('read')
      expect(await automationToolsFor(mcpClient, sync.accessToken)).toEqual([])

      // WHEN: she connects "Atelier Desk" choosing read and change
      const desk = await connectThroughScreen({ page, request, oauthClient }, deskId, (screen) =>
        accessChoice(screen).readAndChange.check()
      )

      // THEN: that connection is offered the automation
      expect(await automationToolsFor(mcpClient, desk.accessToken)).toEqual([MARK_WON_TOOL])
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-ACCESS-012: when a client asks for the consent screen again, the screen starts on the access the connection already has and says so, so Allow keeps a read-and-change connection as it is',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedMember, oauthClient }) => {
      // GIVEN: Margaux connected "Atelier Desk" to read and change
      await startServerWithSchema(ATELIER_APP, { env: MCP_ON })
      const deskId = await registerNativeClient(oauthClient, 'Atelier Desk')
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      await connectThroughScreen({ page, request, oauthClient }, deskId, (screen) =>
        accessChoice(screen).readAndChange.check()
      )
      expect((await connectionsOf(request))[0]!['access']).toBe('full')

      // WHEN: the client sends her browser to authorize again, forcing the consent screen
      const pkce = await generatePkcePair()
      const resource = await discoverMcpResourceIdentifier(request)
      await page.goto(`${authorizeLink(deskId, pkce.codeChallenge, resource)}&prompt=consent`)
      await expect(page).toHaveURL(/\/oauth\/consent\?/)

      // THEN: the screen starts on read and change, the access the connection
      // has, and tells her what the connection can do today
      await expect(accessChoice(page).readAndChange).toBeChecked()
      await expect(page.getByTestId('oauth-consent-current-access')).toContainText(
        'Read and change'
      )

      // WHEN: she clicks Allow without touching the choice
      await page.locator('#oauth-consent-allow').click()
      await page.waitForURL((url) => url.href.startsWith(LOOPBACK_CALLBACK))

      // THEN: the connection still reads and changes
      expect((await connectionsOf(request))[0]!['access']).toBe('full')
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-ACCESS-013: the sign-in library’s read of one consent by id answers 404 for the caller’s own consent, another person’s and an id nobody holds alike, so it tells no one which consent ids exist',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, oauthClient }) => {
      // GIVEN: Paul and then Margaux each connected "Atelier Sync"
      await startServerWithSchema(ATELIER_APP, { env: MCP_ON })
      const clientId = await registerNativeClient(oauthClient, 'Atelier Sync')
      await createAuthenticatedMember({ email: 'paul@atelier-nord.example' })
      await connectWithoutChoice(request, oauthClient, clientId)
      const paulsConsent = await ownConsentId(request, clientId)
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      await connectWithoutChoice(request, oauthClient, clientId)
      const margauxsConsent = await ownConsentId(request, clientId)
      expect(margauxsConsent).not.toBe(paulsConsent)

      // WHEN: Margaux reads her own consent, Paul's, and an id nobody holds
      const readConsent = (id: string) =>
        request.get(`/api/auth/oauth2/get-consent?${new URLSearchParams({ id }).toString()}`)
      const nowhere = await (await request.get('/api/auth/oauth2/no-such-endpoint')).text()
      const answers = [
        await readConsent(margauxsConsent),
        await readConsent(paulsConsent),
        await readConsent('consent-nobody-holds'),
      ]

      // THEN: each answers as an address the server does not have
      for (const answer of answers) {
        expect(answer.status()).toBe(404)
        expect(await answer.text()).toBe(nowhere)
      }

      // AND: the library's list of her own consents still answers
      expect(await ownConsentId(request, clientId)).toBe(margauxsConsent)
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-ACCESS-014: a consent holding a name the endpoint does not know is refused with 400 and sends no code, and a change of what a connection may do holding one is refused with 400 and changes nothing',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, oauthClient }) => {
      // GIVEN: the quote desk with MCP on, and Margaux, a member, signed in
      await startServerWithSchema(ATELIER_APP, { env: MCP_ON })
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      // WHEN: her Allow, then her change of the connection, hold an unknown name (in the helper)
      // THEN: 400 and no code, 400 and no change, while the names each has are taken
      await expectUnknownConsentNameRefused(request, oauthClient)
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-CONNECTION-ACCESS-REGRESSION: a person connects one client read only and one to read and change, sees both on the connected apps page, widens the first, and each client gets what she chose',
    { tag: ['@regression', '@domain:auth'] },
    async ({
      page,
      request,
      playwright,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      oauthClient,
      mcpClient,
      executeQuery,
    }) => {
      const server = await startServerWithSchema(ATELIER_APP, { env: MCP_ON })
      const syncId = await registerNativeClient(oauthClient, 'Atelier Sync')
      const deskId = await registerNativeClient(oauthClient, 'Atelier Desk')
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      let sync: Connector | undefined
      let desk: Connector | undefined

      await test.step('APP-AUTH-OAUTH-SERVER-ACCESS-001: the consent screen asks, read only to start with, and a read-only connection may call only the tools that change nothing', async () => {
        sync = await connectThroughScreen(
          { page, request, oauthClient },
          syncId,
          async (screen) => {
            await expect(accessChoice(screen).readOnly).toBeChecked()
          }
        )
        expect(await dealToolsFor(mcpClient, sync.accessToken)).toEqual([...READ_TOOLS].toSorted())
        const refused = await mcpClient.callToolRaw('atelier_deals_create', { title: 'Re-caning' })
        const unknown = await mcpClient.callToolRaw('atelier_deals_archive', {})
        expect(errorCodeOf(refused)).toBe(errorCodeOf(unknown))
      })

      await test.step('APP-AUTH-OAUTH-SERVER-ACCESS-002: read and change offers the tools that change', async () => {
        desk = await connectThroughScreen({ page, request, oauthClient }, deskId, (screen) =>
          accessChoice(screen).readAndChange.check()
        )
        expect(await dealToolsFor(mcpClient, desk.accessToken)).toEqual(
          [...READ_TOOLS, ...CHANGE_TOOLS].toSorted()
        )
      })

      await test.step('APP-AUTH-OAUTH-SERVER-ACCESS-012: a re-consent starts on the access the connection has, and Allow keeps it', async () => {
        const pkce = await generatePkcePair()
        const resource = await discoverMcpResourceIdentifier(request)
        await page.goto(`${authorizeLink(deskId, pkce.codeChallenge, resource)}&prompt=consent`)
        await expect(accessChoice(page).readAndChange).toBeChecked()
        await expect(page.getByTestId('oauth-consent-current-access')).toContainText(
          'Read and change'
        )
        await page.locator('#oauth-consent-allow').click()
        await page.waitForURL((url) => url.href.startsWith(LOOPBACK_CALLBACK))
        const deskRow = (await connectionsOf(request)).find((row) => row['name'] === 'Atelier Desk')
        expect(deskRow!['access']).toBe('full')
      })

      await test.step('APP-AUTH-OAUTH-SERVER-ACCESS-003: each connection keeps its access across a refresh', async () => {
        const client = await playwright.request.newContext({ baseURL: server.url })
        try {
          expect(await dealToolsFor(mcpClient, await refreshed(client, sync!))).toEqual(
            [...READ_TOOLS].toSorted()
          )
        } finally {
          await client.dispose()
        }
      })

      await test.step('APP-AUTH-OAUTH-SERVER-ACCESS-004: the page and the account API say what each connection may do', async () => {
        await page.goto('/oauth/connected-apps')
        await expect(rowOf(page, 'Atelier Sync').getByTestId('connected-app-access')).toHaveText(
          'Read only'
        )
        const byName = Object.fromEntries(
          (await connectionsOf(request)).map((row) => [row['name'], row['access']])
        )
        expect(byName).toEqual({ 'Atelier Sync': 'read', 'Atelier Desk': 'full' })
      })

      await test.step('APP-AUTH-OAUTH-SERVER-ACCESS-005: widening on the page takes effect on the next call with the same token', async () => {
        const row = rowOf(page, 'Atelier Sync')
        await row.getByRole('button', { name: 'Change access' }).click()
        await page.getByRole('menuitemradio', { name: 'Read and change' }).click()
        await page.getByRole('alertdialog').getByRole('button', { name: 'Allow changes' }).click()
        await expect(row.getByTestId('connected-app-access')).toHaveText('Read and change')
        expect(await dealToolsFor(mcpClient, sync!.accessToken)).toEqual(
          [...READ_TOOLS, ...CHANGE_TOOLS].toSorted()
        )
      })

      await test.step('APP-AUTH-OAUTH-SERVER-ACCESS-006: the account API narrows a connection and refuses an unknown value', async () => {
        const deskRow = (await connectionsOf(request)).find((row) => row['name'] === 'Atelier Desk')
        const own = `/api/account/connected-apps/${String(deskRow!['id'])}`
        expect((await request.patch(own, { data: { access: 'admin' } })).status()).toBe(400)
        const narrowed = await request.patch(own, { data: { access: 'read' } })
        expect(await narrowed.json()).toMatchObject({ access: 'read' })
        expect(await dealToolsFor(mcpClient, desk!.accessToken)).toEqual([...READ_TOOLS].toSorted())
      })

      await test.step('APP-AUTH-OAUTH-SERVER-ACCESS-009: the library’s consent delete and change answer 404 and end nothing', async () => {
        const listed = (await (
          await request.get('/api/auth/oauth2/get-consents')
        ).json()) as ReadonlyArray<{
          readonly id: string
        }>
        const deleted = await request.post('/api/auth/oauth2/delete-consent', {
          data: { id: listed[0]!.id },
        })
        expect(deleted.status()).toBe(404)
        expect(await connectionsOf(request)).toHaveLength(2)
      })

      await test.step('APP-AUTH-OAUTH-SERVER-ACCESS-013: the library’s read of one consent by id answers 404, her own consent included', async () => {
        const own = await ownConsentId(request, syncId)
        const read = await request.get(`/api/auth/oauth2/get-consent?id=${encodeURIComponent(own)}`)
        const nowhere = await (await request.get('/api/auth/oauth2/no-such-endpoint')).text()
        expect(read.status()).toBe(404)
        expect(await read.text()).toBe(nowhere)
      })

      await test.step('APP-AUTH-OAUTH-SERVER-ACCESS-007: a viewer is asked nothing and connects read only', async () => {
        await createAuthenticatedViewer({ email: 'ines@atelier-nord.example' })
        await connectThroughScreen({ page, request, oauthClient }, syncId, async (screen) => {
          await expect(screen.getByRole('radio')).toHaveCount(0)
        })
        expect((await connectionsOf(request))[0]!['access']).toBe('read')
      })

      await test.step('APP-AUTH-OAUTH-SERVER-ACCESS-008: an Allow with no choice is recorded read only, and a consent holding no choice reads only', async () => {
        const blankId = await registerNativeClient(oauthClient, 'Atelier Ledger')
        await createAuthenticatedMember({ email: 'paul@atelier-nord.example' })
        const ledger = await connectWithoutChoice(request, oauthClient, blankId)
        expect((await connectionsOf(request))[0]!['access']).toBe('read')
        expect(await dealToolsFor(mcpClient, ledger.accessToken)).toEqual(
          [...READ_TOOLS].toSorted()
        )
        await executeQuery(`UPDATE auth.oauth_consent SET access = NULL WHERE client_id = $1`, [
          blankId,
        ])
        expect((await connectionsOf(request))[0]!['access']).toBe('read')
        expect(await dealToolsFor(mcpClient, ledger.accessToken)).toEqual(
          [...READ_TOOLS].toSorted()
        )
      })

      await test.step('APP-AUTH-OAUTH-SERVER-ACCESS-010: the sentence above the choice names where the client acts, never what it may do', async () => {
        await page.goto(`/oauth/consent?client_id=${deskId}`)
        await expect(accessChoice(page).readOnly).toBeChecked()
        const reachSentence = page
          .getByTestId('oauth-consent-account')
          .locator('xpath=following-sibling::p')
          .first()
        await expect(reachSentence).toBeVisible()
        await expect(reachSentence).not.toContainText(/\b(chang|delet|creat|edit|writ)/i)
        await expect(page.getByTestId('oauth-consent-tables')).toContainText('deals')
      })

      await test.step('APP-AUTH-OAUTH-SERVER-ACCESS-014: a consent or a change holding a name the endpoint does not know gives and changes nothing', async () => {
        await createAuthenticatedMember({ email: 'nora@atelier-nord.example' })
        await expectUnknownConsentNameRefused(request, oauthClient)
      })

      await test.step('APP-AUTH-OAUTH-SERVER-ACCESS-011: an account whose only change is an automation is asked, and a read-only connection is not offered it', async () => {
        await startServerWithSchema(AUTOMATION_DESK_APP, { env: MCP_ON, freshDatabase: true })
        const automationSyncId = await registerNativeClient(oauthClient, 'Atelier Sync')
        const automationDeskId = await registerNativeClient(oauthClient, 'Atelier Desk')
        await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
        const readOnly = await connectThroughScreen(
          { page, request, oauthClient },
          automationSyncId,
          async (screen) => {
            await expect(accessChoice(screen).readOnly).toBeChecked()
          }
        )
        expect(await automationToolsFor(mcpClient, readOnly.accessToken)).toEqual([])
        const readAndChange = await connectThroughScreen(
          { page, request, oauthClient },
          automationDeskId,
          (screen) => accessChoice(screen).readAndChange.check()
        )
        expect(await automationToolsFor(mcpClient, readAndChange.accessToken)).toEqual([
          MARK_WON_TOOL,
        ])
      })
    }
  )
})
