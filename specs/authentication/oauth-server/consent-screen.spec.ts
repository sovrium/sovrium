/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  asBearer,
  buildMcpRequestBody,
  buildMcpRequestHeaders,
  discoverMcpResourceIdentifier,
} from '@/specs/fixtures/mcp'
import { startMetadataDocumentHost } from '@/specs/fixtures/metadata-document-host'
import { generatePkcePair, type OAuthTestHelper } from '@/specs/fixtures/oauth'
import {
  askConsent,
  callMcp,
  closeInDatabase,
  connectClient,
  endMembershipInDatabase,
  fileRecord,
  listed,
  observed,
  registerClient,
  type ConnectedClient,
} from '../_organizations'
import type { AppEncoded } from '@/domain/models/app'
import type { TenantScene } from '@/specs/fixtures/organizations'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for the consent screen a person actually reaches
 *
 * Source: src/presentation/api/auth/oauth-consent-routes.ts
 * Story: docs/user-stories/as-developer/authentication/oauth-server/consent-screen.md
 *
 * The parent file (`specs/authentication/oauth-server.spec.ts`) runs its
 * consent specs on PostgreSQL, and its OAuth fixture posts the consent itself
 * instead of opening the page. These specs open the page and click Allow, on
 * SQLite, the engine an app runs on by default.
 *
 * The organisation a client works in (-083 to -090) follows the run's database,
 * and the regression plays that part on both.
 *
 * The file stays on the spawned server: a client identified by a metadata
 * document is fetched over HTTPS from a host whose CA the server must trust at
 * process start (`specs/fixtures/metadata-document-host.ts`).
 */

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
  grant_types: [
    'authorization_code',
    'refresh_token',
    'urn:ietf:params:oauth:grant-type:jwt-bearer',
  ],
  response_types: ['code'],
  token_endpoint_auth_method: 'none',
})

/** A small CRM whose deals its members work on; no key in it speaks of AI. */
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
  ],
}

/**
 * The quote desk of an atelier: quotes its members work on; suppliers whose
 * table anyone may read but whose only field only an administrator may read, so
 * a member's records list answers it as a table that does not exist; payroll,
 * for administrators. No key in the config speaks of AI: the AI tools offer
 * each account what its role reaches.
 */
const QUOTE_DESK_APP = {
  name: 'atelier',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'quotes',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'amount', type: 'decimal' as const },
      ],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin', 'member'],
      },
    },
    {
      id: 2,
      name: 'suppliers',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      permissions: {
        read: 'all' as const,
        create: ['admin'],
        fields: [{ field: 'name', read: ['admin'] }],
      },
    },
    {
      id: 3,
      name: 'payroll',
      fields: [{ id: 1, name: 'employee', type: 'single-line-text' as const }],
      permissions: { read: ['admin'], create: ['admin'] },
    },
  ],
}

/**
 * The same quote desk with a drop box for receipts a member may file without
 * reading, a manual automation a member may start, and one only an
 * administrator may start (-078).
 */
const QUOTE_DESK_WITH_AUTOMATIONS_APP = {
  ...QUOTE_DESK_APP,
  tables: [
    ...QUOTE_DESK_APP.tables,
    {
      id: 4,
      name: 'receipts',
      fields: [{ id: 1, name: 'reference', type: 'single-line-text' as const }],
      permissions: { read: ['admin'], create: ['admin', 'member'] },
    },
  ],
  automations: [
    {
      name: 'send-quote-reminders',
      trigger: { type: 'manual' as const, requiredRole: 'member' },
      permissions: { trigger: ['admin', 'member'] },
      actions: [
        {
          name: 'remember_reminders',
          type: 'state' as const,
          operator: 'set' as const,
          props: { key: 'reminders_sent', value: 'true' },
        },
      ],
    },
    {
      name: 'close-the-books',
      trigger: { type: 'manual' as const },
      permissions: { trigger: ['admin'] },
      actions: [
        {
          name: 'remember_closing',
          type: 'state' as const,
          operator: 'set' as const,
          props: { key: 'books_closed', value: 'true' },
        },
      ],
    },
  ],
}

/** The authorize link a client opens in the browser: PKCE-S256 and the state it will check. */
const authorizeLink = (input: {
  readonly clientId: string
  readonly redirectUri: string
  readonly codeChallenge: string
  readonly state: string
  readonly resource?: string
}): string => {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    scope: 'openid profile offline_access',
    state: input.state,
    code_challenge: input.codeChallenge,
    code_challenge_method: 'S256',
    ...(input.resource === undefined ? {} : { resource: input.resource }),
  })
  return `/api/auth/oauth2/authorize?${params.toString()}`
}

/** Answer every request under `origin` with a tiny page, so a navigation there completes. */
const answerCallback = async (page: Page, origin: string): Promise<void> => {
  await page.route(`${origin}/**`, (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<p>callback reached</p>' })
  )
}

/**
 * Click Allow on the consent screen and read the query the client receives on
 * its redirect URI.
 */
const allowAndReadCallback = async (page: Page, redirectUri: string): Promise<URLSearchParams> => {
  await page.locator('#oauth-consent-allow').click()
  await page.waitForURL((url) => url.href.startsWith(redirectUri))
  return new URL(page.url()).searchParams
}

/** Trade a refresh token for a new access token, as a public client. */
const refreshAs = (request: APIRequestContext, clientId: string, refreshToken: string) =>
  request.post('/api/auth/oauth2/token', {
    form: { grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId },
  })

/**
 * The tables the consent screen names, read by test id rather than by
 * sentence; an empty list when it names none.
 */
const namedTables = async (page: Page): Promise<readonly string[]> => {
  const tables = page.getByTestId('oauth-consent-tables')
  return (await tables.count()) === 0 ? [] : tables.getByRole('listitem').allTextContents()
}

// ── A connection in an app serving several organisations ────────────────────

const MCP_ON = { MCP_ENABLED: 'true' }

/** The same deals, for studios sharing one app. */
const STUDIOS_APP = {
  name: 'studios',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    allowSignUp: true,
    organizations: {},
  },
  tables: [
    {
      id: 1,
      name: 'deals',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      permissions: { read: 'authenticated', create: 'authenticated' },
    },
  ],
} as const satisfies AppEncoded

const FIRST_DEAL = 'Mural for the first studio'
const SECOND_DEAL = 'Mosaic for the second studio'

/** One deal in each organisation, filed by its own owner. */
const fileDealInEach = async ({ people: { ownerA, ownerB } }: TenantScene): Promise<void> => {
  await fileRecord(ownerA.request, 'deals', { title: FIRST_DEAL })
  await fileRecord(ownerB.request, 'deals', { title: SECOND_DEAL })
}

/** What a client's token answers when it lists the deals. */
const listDealsWith = async (
  scene: TenantScene,
  accessToken: string
): Promise<{ readonly status: number; readonly body: string }> =>
  observed(
    await callMcp(scene.visitor, asBearer(accessToken), 'tools/call', {
      name: 'studios_deals_list',
      arguments: {},
    })
  )

/** A token reads the deals of one organisation, and none of the other. */
const expectReadsOnly = async (
  scene: TenantScene,
  accessToken: string,
  { reads, never }: { readonly reads: string; readonly never: string }
): Promise<void> => {
  const { status, body } = await listDealsWith(scene, accessToken)
  expect(status, body).toBe(200)
  expect(body).toContain(reads)
  expect(body).not.toContain(never)
}

const refreshConnection = ({ request }: { request: APIRequestContext }, client: ConnectedClient) =>
  request.post('/api/auth/oauth2/token', {
    form: {
      grant_type: 'refresh_token',
      refresh_token: client.refreshToken,
      client_id: client.clientId,
      resource: client.resource,
    },
  })

/** A client whose person no longer belongs: its token is no credential, and it obtains no other. */
const expectConnectionEnded = async (
  scene: TenantScene,
  client: ConnectedClient
): Promise<void> => {
  expect((await listDealsWith(scene, client.accessToken)).status).toBe(401)
  const refreshed = await refreshConnection({ request: scene.visitor }, client)
  expect(refreshed.status()).toBe(400)
  expect(await refreshed.json()).toMatchObject({ error: 'invalid_grant' })
}

/** -086: a consent for an organisation that is not hers sends no code, and a person of none has nothing to allow. */
async function expectConsentKeepsToHerOrganizations(
  scene: TenantScene,
  page: Page,
  oauthClient: OAuthTestHelper
): Promise<void> {
  const { memberA, none } = scene.people
  const { a, b } = scene.organizations
  const clientId = await registerClient(oauthClient, 'Claude')
  const resource = await discoverMcpResourceIdentifier(scene.visitor)
  const { codeChallenge } = await generatePkcePair()
  const consentTo = async (organization: string) => {
    const oauthQuery = await askConsent(memberA.request, { clientId, resource, codeChallenge })
    return observed(
      await memberA.request.post('/api/auth/oauth2/consent', {
        data: { accept: true, oauth_query: oauthQuery, access: 'full', organization },
      })
    )
  }

  // WHEN: she consents naming the other studio, then one that does not exist
  const foreign = await consentTo(b.id)
  expect(foreign.status, foreign.body).toBe(404)
  const unknown = await consentTo(crypto.randomUUID())

  // THEN: both are refused alike with 404, and no code is sent
  expect(foreign).toEqual(unknown)
  expect(foreign.body).not.toContain('code=')

  // AND (control): naming her own sends one
  const own = await consentTo(a.id)
  expect(own.status, own.body).toBe(200)
  expect(own.body).toContain('code=')

  // WHEN: a person of no studio opens the consent screen
  const link = authorizeLink({
    clientId,
    redirectUri: LOOPBACK_CALLBACK,
    codeChallenge,
    state: 'state-studios-9f27',
    resource,
  })
  await scene.showPageAs(none)
  await page.goto(link)

  // THEN: she is told so, and has nothing to allow
  await expect(page.getByTestId('oauth-consent-no-organization')).toBeVisible()
  await expect(page.locator('#oauth-consent-allow')).toHaveCount(0)
}

/** -083: the screen names her one studio, or lets her choose, and the token reads that one. */
async function expectOrganizationChosenAtConsent(
  scene: TenantScene,
  page: Page,
  oauthClient: OAuthTestHelper
): Promise<void> {
  const { memberA, both } = scene.people
  const clientId = await registerClient(oauthClient, 'Claude')
  const resource = await discoverMcpResourceIdentifier(scene.visitor)
  const pkce = await generatePkcePair()
  const link = authorizeLink({
    clientId,
    redirectUri: LOOPBACK_CALLBACK,
    codeChallenge: pkce.codeChallenge,
    state: 'state-studios-41c0',
    resource,
  })
  await answerCallback(page, 'http://localhost:33418')

  // WHEN: a person of one studio opens the consent screen
  await scene.showPageAs(memberA)
  await page.goto(link)

  // THEN: it names her studio, and asks her nothing about it
  const organization = page.getByTestId('oauth-consent-organization')
  await expect(page.getByTestId('oauth-consent-account')).toContainText(memberA.email)
  await expect(organization).toContainText('First Organisation')
  await expect(organization.getByRole('radio')).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText('Second Organisation')

  // WHEN: a person of both opens it
  await scene.showPageAs(both)
  await page.goto(link)

  // THEN: she chooses between the two
  await expect(page.getByTestId('oauth-consent-account')).toContainText(both.email)
  await expect(organization.getByRole('radio')).toHaveCount(2)

  // WHEN: she chooses the second and allows it
  await organization.getByRole('radio', { name: 'Second Organisation' }).check()
  const callback = await allowAndReadCallback(page, LOOPBACK_CALLBACK)
  const tokens = await oauthClient.exchangeCode({
    clientId,
    code: callback.get('code') ?? '',
    redirectUri: LOOPBACK_CALLBACK,
    codeVerifier: pkce.codeVerifier,
    resource,
  })

  // THEN: the token reads the deals of that studio, and not of the first
  await expectReadsOnly(scene, tokens.access_token, { reads: SECOND_DEAL, never: FIRST_DEAL })
}

/** -084: a connection keeps the studio it was given for. */
async function expectConnectionKeepsItsOrganization(
  scene: TenantScene,
  page: Page,
  oauthClient: OAuthTestHelper
): Promise<void> {
  const { both } = scene.people
  const { a, b } = scene.organizations
  const client = await connectClient(oauthClient, both, a)
  const firstOnly = { reads: FIRST_DEAL, never: SECOND_DEAL }

  // WHEN: she goes to work in the second
  await scene.workIn(both, b)

  // THEN: the client still reads the first, with its token and with a refreshed one
  await expectReadsOnly(scene, client.accessToken, firstOnly)
  const refreshed = await refreshConnection({ request: scene.visitor }, client)
  expect(refreshed.status(), await refreshed.text()).toBe(200)
  const renewed = (await refreshed.json()) as { readonly access_token: string }
  await expectReadsOnly(scene, renewed.access_token, firstOnly)

  // AND: her connected apps say which studio it works in
  await scene.showPageAs(both)
  await page.goto('/oauth/connected-apps')
  await expect(page.locator('body')).toContainText('Claude')
  await expect(page.locator('body')).toContainText('First Organisation')
}

/** -087: the studio a connection names narrows staff too, and never widens to all of them. */
async function expectStaffConnectionKeepsToItsOrganization(
  scene: TenantScene,
  executeQuery: ExecuteQueryFn,
  oauthClient: OAuthTestHelper
): Promise<void> {
  const { adminOwner } = scene.people
  const client = await connectClient(oauthClient, adminOwner, scene.organizations.b)

  // WHEN: the client of an administrator connected to the second studio lists the deals
  // THEN: it reads that studio's, and not the first one's
  await expectReadsOnly(scene, client.accessToken, { reads: SECOND_DEAL, never: FIRST_DEAL })

  // WHEN: that studio is closed by a road that ended no connection, so she works for none
  await closeInDatabase(executeQuery, scene.dialect, scene.organizations.b)

  // THEN: she reads both studios as staff, and her client is not staff: it reads neither
  const hers = await listed(adminOwner.request, 'deals', 'title')
  expect(hers).toEqual(expect.arrayContaining([FIRST_DEAL, SECOND_DEAL]))
  const { status, body } = await listDealsWith(scene, client.accessToken)
  expect(status, body).toBe(200)
  expect(body).not.toContain(FIRST_DEAL)
  expect(body).not.toContain(SECOND_DEAL)

  // WHEN: her membership of it ends the same way
  await endMembershipInDatabase(executeQuery, scene.dialect, adminOwner)

  // THEN: the token is no credential any more
  expect((await listDealsWith(scene, client.accessToken)).status).toBe(401)
}

/** -088: and it does so when it asks as a page of the console does. */
async function expectStaffConnectionKeepsToItInTheConsole(
  scene: TenantScene,
  oauthClient: OAuthTestHelper
): Promise<void> {
  const { adminOwner } = scene.people
  const client = await connectClient(oauthClient, adminOwner, scene.organizations.b, 'Deal Desk')

  // WHEN: it lists the deals, naming a page of the console as the one it asks from
  const listDeals = { name: 'studios_deals_list', arguments: {} }
  const { status, body } = await observed(
    await scene.visitor.post('/mcp', {
      headers: {
        ...buildMcpRequestHeaders('tools/call', listDeals, asBearer(client.accessToken)),
        referer: new URL('/_admin/records/deals', scene.server.url).href,
      },
      data: buildMcpRequestBody(1, 'tools/call', listDeals),
    })
  )

  // THEN: it reads its studio's, and not the first one's
  expect(status, body).toBe(200)
  expect(body).toContain(SECOND_DEAL)
  expect(body).not.toContain(FIRST_DEAL)
}

/** Leaving the first studio, then closing it, ends the clients connected to it and no other. */
async function expectConnectionsEndWithAccess(
  scene: TenantScene,
  oauthClient: OAuthTestHelper
): Promise<void> {
  const { ownerA, both } = scene.people
  const { a, b } = scene.organizations
  const toFirst = await connectClient(oauthClient, both, a, 'Claude')
  const toSecond = await connectClient(oauthClient, both, b, 'Atelier Sync')
  const owners = await connectClient(oauthClient, ownerA, a, 'Deal Notes')
  for (const { accessToken } of [toFirst, toSecond, owners]) {
    expect((await listDealsWith(scene, accessToken)).status).toBe(200)
  }

  // WHEN: she leaves the first
  const left = await both.request.post(`/api/organizations/${a.id}/leave`)
  expect(left.ok(), `leaving: ${left.status()} ${await left.text()}`).toBe(true)

  // THEN: the client connected to it is refused, and the other one still reads
  await expectConnectionEnded(scene, toFirst)
  const secondOnly = { reads: SECOND_DEAL, never: FIRST_DEAL }
  await expectReadsOnly(scene, toSecond.accessToken, secondOnly)
  expect((await listDealsWith(scene, owners.accessToken)).status).toBe(200)

  // WHEN: the first closes
  await scene.underTest.close(ownerA, a)

  // THEN: the client of its owner is refused too, and the second is untouched
  await expectConnectionEnded(scene, owners)
  await expectReadsOnly(scene, toSecond.accessToken, secondOnly)
}

/** The studios again, with contracts only the owner of each reads. */
const STUDIOS_WITH_CONTRACTS_APP: AppEncoded = {
  ...STUDIOS_APP,
  tables: [
    ...STUDIOS_APP.tables,
    {
      id: 2,
      name: 'contracts',
      fields: [{ id: 1, name: 'client', type: 'single-line-text' }],
      permissions: { read: ['organization:owner'], create: ['organization:owner'] },
    },
  ],
}

/** The tables a token is offered a tool to list. */
const tablesOffered = async (
  scene: TenantScene,
  accessToken: string
): Promise<readonly string[]> => {
  const answer = await callMcp(scene.visitor, asBearer(accessToken), 'tools/list')
  const said = await answer.text()
  expect(answer.status(), said).toBe(200)
  return ['contracts', 'deals'].filter((table) => said.includes(`studios_${table}_list`))
}

/** -089: the screen lists what the client may do in the organisation named beside "Allow". */
async function expectListFollowsTheOrganization(
  scene: TenantScene,
  page: Page,
  oauthClient: OAuthTestHelper
): Promise<void> {
  const { both, ownerB } = scene.people
  const { a, b } = scene.organizations
  await fileRecord(ownerB.request, 'contracts', { client: 'Harbour board' })
  const clientId = await registerClient(oauthClient, 'Claude')
  const resource = await discoverMcpResourceIdentifier(scene.visitor)
  await answerCallback(page, 'http://localhost:33418')
  const organization = page.getByTestId('oauth-consent-organization')
  const choose = (name: string) => organization.getByRole('radio', { name }).check()
  const expectNamed = (tables: readonly string[], which: string) =>
    expect
      .poll(async () => (await namedTables(page)).toSorted(), { message: which })
      .toEqual(tables)

  /** Open the screen while she works in `working`, choose, allow, and take the token. */
  const connect = async (
    working: typeof a,
    choices: readonly (readonly [name: string, tables: readonly string[]])[]
  ): Promise<string> => {
    await scene.workIn(both, working)
    await scene.showPageAs(both)
    const pkce = await generatePkcePair()
    await page.goto(
      authorizeLink({
        clientId,
        redirectUri: LOOPBACK_CALLBACK,
        codeChallenge: pkce.codeChallenge,
        state: 'state-studios-7e19',
        resource,
      })
    )
    for (const [name, tables] of choices) {
      await choose(name)
      await expectNamed(tables, `${name}, while she works in ${working.name}`)
    }
    const callback = await allowAndReadCallback(page, LOOPBACK_CALLBACK)
    const { access_token: token } = await oauthClient.exchangeCode({
      clientId,
      code: callback.get('code') ?? '',
      redirectUri: LOOPBACK_CALLBACK,
      codeVerifier: pkce.codeVerifier,
      resource,
    })
    return token
  }

  // WHEN: working in the studio she is a member of, she goes over both and allows the one she owns
  const member = ['First Organisation', ['deals']] as const
  const owner = ['Second Organisation', ['contracts', 'deals']] as const
  const toHers = await connect(a, [member, owner])

  // THEN: the client reads the deals and the contracts of that one
  expect(await tablesOffered(scene, toHers)).toEqual(['contracts', 'deals'])
  await expectReadsOnly(scene, toHers, { reads: SECOND_DEAL, never: FIRST_DEAL })

  // WHEN: working in the one she owns, she allows the one she is a member of
  const toTheOther = await connect(b, [owner, member])

  // THEN: the client reads its deals, and is offered no contracts
  expect(await tablesOffered(scene, toTheOther)).toEqual(['deals'])
  await expectReadsOnly(scene, toTheOther, { reads: FIRST_DEAL, never: SECOND_DEAL })
}

/** -090: each connection says what it reaches in its own organisation, wherever she works. */
async function expectRowsSayWhatEachReaches(
  scene: TenantScene,
  page: Page,
  oauthClient: OAuthTestHelper
): Promise<void> {
  const { both, ownerB } = scene.people
  const { a, b } = scene.organizations
  await fileRecord(ownerB.request, 'contracts', { client: 'Harbour board' })
  const asOwner = await connectClient(oauthClient, both, b, 'Claude')
  const asMember = await connectClient(oauthClient, both, a, 'Le Chat')
  const reached = {
    Claude: await tablesOffered(scene, asOwner.accessToken),
    'Le Chat': await tablesOffered(scene, asMember.accessToken),
  }
  expect(reached).toEqual({ Claude: ['contracts', 'deals'], 'Le Chat': ['deals'] })

  for (const working of [a, b]) {
    // WHEN: she reads her connections while she works in one studio, then in the other
    await scene.workIn(both, working)
    const answer = await both.request.get('/api/account/connected-apps')
    const { connections } = (await answer.json()) as {
      readonly connections: readonly { readonly name: string; readonly tables: readonly string[] }[]
    }

    // THEN: each names the tables its client is offered
    const named = Object.fromEntries(
      connections.map(({ name, tables }) => [name, tables.toSorted()])
    )
    expect(named, `while she works in ${working.name}`).toEqual(reached)

    // AND: the page says the same
    await scene.showPageAs(both)
    await page.goto('/oauth/connected-apps')
    for (const [name, tables] of Object.entries(reached)) {
      const row = page.getByTestId('connected-app').filter({ hasText: name })
      const listed = row.getByTestId('connected-app-tables').getByRole('listitem')
      expect((await listed.allTextContents()).toSorted(), `${name} on the page`).toEqual(tables)
    }
  }
}

test.describe('US-AUTH-OAUTH-SERVER-CONSENT-SCREEN: Connect a client through the consent screen on any engine', () => {
  test(
    'APP-AUTH-OAUTH-SERVER-049: on SQLite, a person opens a registered client’s authorize link, sees the consent screen naming its redirect origin, clicks Allow, and the client exchanges the code and refreshes the token',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedMember, oauthClient }) => {
      // GIVEN: an app on SQLite, a native client registered by an administrator,
      // and a member signed in
      await startServerWithSchema(ATELIER_APP, { databaseEngine: 'sqlite' })
      const { client_id } = await oauthClient.registerClient({
        clientName: 'Atelier Sync',
        redirectUris: [LOOPBACK_CALLBACK],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
        grantTypes: ['authorization_code', 'refresh_token'],
      })
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      await answerCallback(page, 'http://localhost:33418')
      const pkce = await generatePkcePair()

      // WHEN: she opens the authorize link the client hands her browser
      await page.goto(
        authorizeLink({
          clientId: client_id,
          redirectUri: LOOPBACK_CALLBACK,
          codeChallenge: pkce.codeChallenge,
          state: 'state-sqlite-5e21',
        })
      )

      // THEN: the consent screen shows, naming where the browser will be sent
      await expect(page).toHaveURL(/\/oauth\/consent\?/)
      await expect(page.locator('#oauth-consent-allow')).toBeVisible()
      await expect(page.locator('body')).toContainText('localhost:33418')

      // WHEN: she clicks Allow
      const callback = await allowAndReadCallback(page, LOOPBACK_CALLBACK)

      // THEN: the client receives a code and its own state
      expect(callback.get('state')).toBe('state-sqlite-5e21')
      const code = callback.get('code') ?? ''
      expect(code).toMatch(/\S{10,}/)

      // AND WHEN: the client exchanges the code, then refreshes the token
      const tokens = await oauthClient.exchangeCode({
        clientId: client_id,
        code,
        redirectUri: LOOPBACK_CALLBACK,
        codeVerifier: pkce.codeVerifier,
      })
      const refreshed = await refreshAs(request, client_id, String(tokens.refresh_token))

      // THEN: both answers carry a bearer token, and the refreshed one is new
      expect(tokens.access_token.length).toBeGreaterThan(0)
      expect(refreshed.status()).toBe(200)
      const renewed = (await refreshed.json()) as { readonly access_token: string }
      expect(renewed.access_token).not.toBe(tokens.access_token)
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-050: on SQLite, a person connects a client identified by its metadata document through the consent screen, and the token it obtains lists the MCP tools',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
      mcpClient,
    }) => {
      // GIVEN: Claude's published document, served at an https address
      const path = '/oauth/mcp-oauth-client-metadata'
      const served = await startMetadataDocumentHost('claude-client.test', {
        [path]: { document: claudeHostedDocument },
      })
      const clientId = served.url(path)
      try {
        // AND: an app on SQLite with MCP on, and a member signed in
        await startServerWithSchema(ATELIER_APP, {
          databaseEngine: 'sqlite',
          env: { MCP_ENABLED: 'true', ...served.serverEnv },
        })
        await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
        await answerCallback(page, 'https://claude.ai')
        const resource = await discoverMcpResourceIdentifier(request)
        const pkce = await generatePkcePair()

        // WHEN: Claude sends her browser to the authorize link naming its document
        await page.goto(
          authorizeLink({
            clientId,
            redirectUri: CLAUDE_HOSTED_CALLBACK,
            codeChallenge: pkce.codeChallenge,
            state: 'claude-sqlite-77ab',
            resource,
          })
        )

        // THEN: the consent screen says who vouches for the client: its document's host
        await expect(page).toHaveURL(/\/oauth\/consent\?/)
        await expect(page.locator('body')).toContainText('Identified by')
        await expect(page.locator('body')).toContainText('claude-client.test')

        // WHEN: she clicks Allow, and Claude exchanges the code for this MCP server
        const callback = await allowAndReadCallback(page, CLAUDE_HOSTED_CALLBACK)
        expect(callback.get('state')).toBe('claude-sqlite-77ab')
        const tokens = await oauthClient.exchangeCode({
          clientId,
          code: callback.get('code') ?? '',
          redirectUri: CLAUDE_HOSTED_CALLBACK,
          codeVerifier: pkce.codeVerifier,
          resource,
        })

        // THEN: the token opens the MCP endpoint, which offers her the deal tools
        await mcpClient.connect('http', asBearer(tokens.access_token))
        const tools = (await mcpClient.listTools()).tools.map((tool) => tool.name)
        expect(tools).toEqual(expect.arrayContaining(['atelier_deals_list']))
      } finally {
        await served.close()
      }
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-051: the consent screen names a table only when the AI tools offer the signed-in account a tool of it, so a table whose fields the account may not read is not named',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember, oauthClient }) => {
      // GIVEN: the quote desk with MCP on and no AI-specific key, a registered
      // client, and a member signed in
      await startServerWithSchema(QUOTE_DESK_APP, { env: { MCP_ENABLED: 'true' } })
      const { client_id } = await oauthClient.registerClient({
        clientName: 'Claude',
        redirectUris: [LOOPBACK_CALLBACK],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })
      await createAuthenticatedMember({ email: 'hugo@atelier-nord.example' })

      // WHEN: he opens the consent screen
      await page.goto(`/oauth/consent?client_id=${client_id}&scope=openid`)

      // THEN: it names the quotes, whose tools he will be offered
      await expect(page.getByTestId('oauth-consent-account')).toContainText(
        'hugo@atelier-nord.example'
      )
      expect(await namedTables(page)).toEqual(['quotes'])

      // AND: neither the suppliers, which his role may read but none of whose
      // fields he may, nor the payroll, out of his reach, is named anywhere
      const html = await page.content()
      expect(html).not.toContain('suppliers')
      expect(html).not.toContain('payroll')
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-076: the consent screen never shows or loads the logo a client names for itself: no image points at it and the browser sends its host no request',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: a client whose metadata document names a logo on its own host
      const path = '/oauth/notes-client-metadata'
      const served = await startMetadataDocumentHost('notes-client.test', {
        [path]: {
          document: (clientId: string) => ({
            ...claudeHostedDocument(clientId),
            client_name: 'Atelier Notes',
            logo_uri: new URL('/logo.png', clientId).href,
          }),
        },
      })
      const clientId = served.url(path)
      try {
        // AND: an app with MCP on, and a member signed in
        await startServerWithSchema(ATELIER_APP, {
          env: { MCP_ENABLED: 'true', ...served.serverEnv },
        })
        await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
        const resource = await discoverMcpResourceIdentifier(request)
        const pkce = await generatePkcePair()
        const toClientHost: string[] = []
        page.on('request', (sent) => {
          if (new URL(sent.url()).hostname === 'notes-client.test') toClientHost.push(sent.url())
        })

        // WHEN: she opens the client's authorize link and reaches the consent screen
        await page.goto(
          authorizeLink({
            clientId,
            redirectUri: CLAUDE_HOSTED_CALLBACK,
            codeChallenge: pkce.codeChallenge,
            state: 'state-logo-7c42',
            resource,
          })
        )
        await expect(page.locator('#oauth-consent-allow')).toBeVisible()
        await expect(page.locator('body')).toContainText('Atelier Notes')

        // THEN: no image on the screen points at the client's logo
        await expect(page.locator('img[src*="notes-client.test"]')).toHaveCount(0)
        expect(await page.content()).not.toContain('/logo.png')

        // AND: neither the browser nor the server ever asked the client's host for it
        expect(toClientHost).toEqual([])
        expect(served.fetches('/logo.png')).toBe(0)
      } finally {
        await served.close()
      }
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-078: with no AI-specific key in the config, the consent screen names every table the signed-in account reaches and every manual automation it may start, and no automation it may not start',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember, oauthClient }) => {
      // GIVEN: the quote desk with its receipts drop box and two manual
      // automations, MCP on and no AI-specific key, a registered client, and
      // Hugo, a member, signed in
      await startServerWithSchema(QUOTE_DESK_WITH_AUTOMATIONS_APP, {
        env: { MCP_ENABLED: 'true' },
      })
      const { client_id } = await oauthClient.registerClient({
        clientName: 'Claude',
        redirectUris: [LOOPBACK_CALLBACK],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })
      await createAuthenticatedMember({ email: 'hugo@atelier-nord.example' })

      // WHEN: he opens the consent screen
      await page.goto(`/oauth/consent?client_id=${client_id}&scope=openid`)

      // THEN: it names every table his account reaches: the quotes he reads and
      // writes, and the receipts he may file without reading them
      await expect(page.getByTestId('oauth-consent-account')).toContainText(
        'hugo@atelier-nord.example'
      )
      expect(await namedTables(page)).toEqual(['quotes', 'receipts'])

      // AND: beneath them, the manual automation he may start
      await expect(page.getByTestId('oauth-consent-automations').getByRole('listitem')).toHaveText([
        'send-quote-reminders',
      ])

      // AND: neither the automation only an administrator may start, nor the
      // tables out of his reach, is named anywhere on the screen
      const html = await page.content()
      expect(html).not.toContain('close-the-books')
      expect(html).not.toContain('payroll')
      expect(html).not.toContain('suppliers')
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-081: on an instance whose operator turned MCP on with the stdio transport, which serves no AI tool over HTTP, the consent screen names no table and no automation',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedMember, oauthClient }) => {
      // GIVEN: the quote desk with its two manual automations, started with
      // MCP_ENABLED=true and MCP_TRANSPORT=stdio, so the HTTP MCP route is not
      // mounted, a registered client, and Hugo, a member, signed in
      await startServerWithSchema(QUOTE_DESK_WITH_AUTOMATIONS_APP, {
        env: { MCP_ENABLED: 'true', MCP_TRANSPORT: 'stdio' },
      })
      const { client_id } = await oauthClient.registerClient({
        clientName: 'Claude',
        redirectUris: [LOOPBACK_CALLBACK],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })
      await createAuthenticatedMember({ email: 'hugo@atelier-nord.example' })

      // AND: no AI tool is served over HTTP on this instance
      expect((await request.post('/mcp', { data: {} })).status()).toBe(404)

      // WHEN: he opens the consent screen
      await page.goto(`/oauth/consent?client_id=${client_id}&scope=openid`)

      // THEN: the screen is the consent screen, naming his account and offering Allow
      await expect(page.getByTestId('oauth-consent-account')).toContainText(
        'hugo@atelier-nord.example'
      )
      await expect(page.locator('#oauth-consent-allow')).toBeVisible()

      // AND: it names no table and no automation, since no tool reaches them
      expect(await namedTables(page)).toEqual([])
      await expect(page.getByTestId('oauth-consent-automations')).toHaveCount(0)
      const html = await page.content()
      expect(html).not.toContain('send-quote-reminders')
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-083: in an app serving several organisations, the consent screen names the one of a person who has one and lets a person of two choose, and the token reads that one’s records only',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, oauthClient }) => {
      // GIVEN: two studios with a deal each, and a client registered with the app
      const scene = await startTenantApp(STUDIOS_APP, {
        people: ['ownerA', 'memberA', 'ownerB', 'both'],
        env: MCP_ON,
      })
      await fileDealInEach(scene)
      // WHEN: a person of one opens the consent screen, then a person of both (in the helper)
      // THEN: it names the one, offers the two, and the token reads the chosen one only
      await expectOrganizationChosenAtConsent(scene, page, oauthClient)
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-084: a connection keeps its organisation when the person goes to work in another, through a refresh of its token, and her connected apps name it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, oauthClient }) => {
      // GIVEN: a person of both studios whose client is connected to the first
      const scene = await startTenantApp(STUDIOS_APP, {
        people: ['ownerA', 'ownerB', 'both'],
        env: MCP_ON,
      })
      await fileDealInEach(scene)
      // WHEN: she goes to work in the second, and its token is refreshed (in the helper)
      // THEN: the client still reads the first only, and her connected apps name it
      await expectConnectionKeepsItsOrganization(scene, page, oauthClient)
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-085: when the person leaves the organisation or it closes, the connection’s token answers 401 and its refresh is refused, while her connection to the other organisation still works',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, oauthClient }) => {
      // GIVEN: a person of both studios with a client connected to each, and the owner of the
      // first with one of her own
      const scene = await startTenantApp(STUDIOS_APP, {
        people: ['ownerA', 'ownerB', 'both'],
        env: MCP_ON,
      })
      await fileDealInEach(scene)
      // WHEN: she leaves the first, then it closes (in the helper)
      // THEN: each client of it is refused, and the one connected to the second still reads
      await expectConnectionsEndWithAccess(scene, oauthClient)
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-086: a consent naming an organisation she does not belong to is refused and sends no code, and a person of no organisation is told she has none, with no Allow button',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, oauthClient }) => {
      // GIVEN: a member of the first studio, a person of none, and a registered client
      const scene = await startTenantApp(STUDIOS_APP, {
        people: ['memberA', 'none'],
        env: MCP_ON,
      })
      // WHEN: she consents naming another studio, and the person of none opens the screen (in the helper)
      // THEN: 404 and no code, and nothing to allow
      await expectConsentKeepsToHerOrganizations(scene, page, oauthClient)
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-087: a client an administrator connected to one organisation reads that one alone, and never becomes a client of all of them once it closes or she leaves it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery, oauthClient }) => {
      // GIVEN: two studios with a deal each, and an administrator who owns the second
      const scene = await startTenantApp(STUDIOS_APP, {
        people: ['ownerA', 'ownerB', 'adminOwner'],
        env: MCP_ON,
      })
      await fileDealInEach(scene)
      // WHEN: her client reads, before and after that studio closes and she belongs to it (in the helper)
      // THEN: the second studio's deal, then none, then 401
      await expectStaffConnectionKeepsToItsOrganization(scene, executeQuery, oauthClient)
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-088: a client an administrator connected to one organisation reads that one alone when it asks as the console does',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, oauthClient }) => {
      // GIVEN: two studios with a deal each, and an administrator who owns the second
      const scene = await startTenantApp(STUDIOS_APP, {
        people: ['ownerA', 'ownerB', 'adminOwner'],
        env: MCP_ON,
      })
      await fileDealInEach(scene)
      // WHEN: her client names a page of the console as the one it asks from (in the helper)
      // THEN: it reads the second studio's deal alone
      await expectStaffConnectionKeepsToItInTheConsole(scene, oauthClient)
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-089: the consent screen lists what the client may do in the organisation named beside "Allow", whichever the person works in, and the connection is given that and no more',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, oauthClient }) => {
      // GIVEN: a member of the first studio who owns the second, and contracts only an owner reads
      const scene = await startTenantApp(STUDIOS_WITH_CONTRACTS_APP, {
        people: ['ownerA', 'ownerB', 'both'],
        env: MCP_ON,
      })
      await fileDealInEach(scene)
      // WHEN: she opens the screen from each studio and allows the other (in the helper)
      // THEN: the tables named follow her choice, and each token is offered those alone
      await expectListFollowsTheOrganization(scene, page, oauthClient)
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-090: the connected apps of a person of two organisations name, for each connection, the tables it reaches in its own organisation, whichever she works in',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startTenantApp, oauthClient }) => {
      // GIVEN: a member of the first studio who owns the second, and a client connected to each
      const scene = await startTenantApp(STUDIOS_WITH_CONTRACTS_APP, {
        people: ['ownerA', 'ownerB', 'both'],
        env: MCP_ON,
      })
      await fileDealInEach(scene)
      // WHEN: she reads her connections while she works in one studio, then in the other (in the helper)
      // THEN: each names what its client is offered, in the account API and on the page
      await expectRowsSayWhatEachReaches(scene, page, oauthClient)
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-CONSENT-SCREEN-REGRESSION: a person connects a registered client and Claude through the consent screen on SQLite, and the screen names only the tables the tools offer',
    { tag: ['@regression', '@domain:auth'] },
    async ({
      mcpClient,
      page,
      request,
      startServerWithSchema,
      startTenantApp,
      createAuthenticatedMember,
      executeQuery,
      oauthClient,
    }) => {
      // The organisation half boots its two apps once per database
      test.slow()

      await test.step('APP-AUTH-OAUTH-SERVER-050: Claude connects through the consent screen on SQLite and lists the MCP tools', async () => {
        const path = '/oauth/mcp-oauth-client-metadata'
        const served = await startMetadataDocumentHost('claude-client.test', {
          [path]: { document: claudeHostedDocument },
        })
        const clientId = served.url(path)
        try {
          await startServerWithSchema(ATELIER_APP, {
            databaseEngine: 'sqlite',
            env: { MCP_ENABLED: 'true', ...served.serverEnv },
          })
          await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
          await answerCallback(page, 'https://claude.ai')
          const resource = await discoverMcpResourceIdentifier(request)
          const pkce = await generatePkcePair()
          await page.goto(
            authorizeLink({
              clientId,
              redirectUri: CLAUDE_HOSTED_CALLBACK,
              codeChallenge: pkce.codeChallenge,
              state: 'claude-sqlite-77ab',
              resource,
            })
          )
          await expect(page.locator('body')).toContainText('Identified by')
          const callback = await allowAndReadCallback(page, CLAUDE_HOSTED_CALLBACK)
          const tokens = await oauthClient.exchangeCode({
            clientId,
            code: callback.get('code') ?? '',
            redirectUri: CLAUDE_HOSTED_CALLBACK,
            codeVerifier: pkce.codeVerifier,
            resource,
          })
          await mcpClient.connect('http', asBearer(tokens.access_token))
          const tools = (await mcpClient.listTools()).tools.map((tool) => tool.name)
          expect(tools).toEqual(expect.arrayContaining(['atelier_deals_list']))
        } finally {
          await served.close()
        }
      })

      await test.step('APP-AUTH-OAUTH-SERVER-076: the consent screen never shows or loads the logo a client names for itself', async () => {
        const path = '/oauth/notes-client-metadata'
        const served = await startMetadataDocumentHost('notes-client.test', {
          [path]: {
            document: (clientId: string) => ({
              ...claudeHostedDocument(clientId),
              client_name: 'Atelier Notes',
              logo_uri: new URL('/logo.png', clientId).href,
            }),
          },
        })
        const clientId = served.url(path)
        try {
          await startServerWithSchema(ATELIER_APP, {
            databaseEngine: 'sqlite',
            env: { MCP_ENABLED: 'true', ...served.serverEnv },
          })
          await createAuthenticatedMember({ email: 'louis@atelier-nord.example' })
          const resource = await discoverMcpResourceIdentifier(request)
          const pkce = await generatePkcePair()
          const toClientHost: string[] = []
          page.on('request', (sent) => {
            if (new URL(sent.url()).hostname === 'notes-client.test') toClientHost.push(sent.url())
          })
          await page.goto(
            authorizeLink({
              clientId,
              redirectUri: CLAUDE_HOSTED_CALLBACK,
              codeChallenge: pkce.codeChallenge,
              state: 'state-logo-3d18',
              resource,
            })
          )
          await expect(page.locator('body')).toContainText('Atelier Notes')
          await expect(page.locator('img[src*="notes-client.test"]')).toHaveCount(0)
          expect(toClientHost).toEqual([])
          expect(served.fetches('/logo.png')).toBe(0)
        } finally {
          await served.close()
        }
      })

      await test.step('APP-AUTH-OAUTH-SERVER-049: a registered client connects through the consent screen on SQLite', async () => {
        await startServerWithSchema(ATELIER_APP, { databaseEngine: 'sqlite', freshDatabase: true })
        const { client_id } = await oauthClient.registerClient({
          clientName: 'Atelier Sync',
          redirectUris: [LOOPBACK_CALLBACK],
          applicationType: 'native',
          tokenEndpointAuthMethod: 'none',
          grantTypes: ['authorization_code', 'refresh_token'],
        })
        await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
        await answerCallback(page, 'http://localhost:33418')
        const pkce = await generatePkcePair()
        await page.goto(
          authorizeLink({
            clientId: client_id,
            redirectUri: LOOPBACK_CALLBACK,
            codeChallenge: pkce.codeChallenge,
            state: 'state-sqlite-5e21',
          })
        )
        await expect(page).toHaveURL(/\/oauth\/consent\?/)
        await expect(page.locator('body')).toContainText('localhost:33418')
        const callback = await allowAndReadCallback(page, LOOPBACK_CALLBACK)
        expect(callback.get('state')).toBe('state-sqlite-5e21')
        const tokens = await oauthClient.exchangeCode({
          clientId: client_id,
          code: callback.get('code') ?? '',
          redirectUri: LOOPBACK_CALLBACK,
          codeVerifier: pkce.codeVerifier,
        })
        const refreshed = await refreshAs(request, client_id, String(tokens.refresh_token))
        expect(refreshed.status()).toBe(200)
      })

      await test.step('APP-AUTH-OAUTH-SERVER-051: the screen names only the tables the tools offer', async () => {
        await startServerWithSchema(QUOTE_DESK_APP, {
          freshDatabase: true,
          env: { MCP_ENABLED: 'true' },
        })
        const { client_id } = await oauthClient.registerClient({
          clientName: 'Claude',
          redirectUris: [LOOPBACK_CALLBACK],
          applicationType: 'native',
          tokenEndpointAuthMethod: 'none',
        })
        await createAuthenticatedMember({ email: 'hugo@atelier-nord.example' })
        await page.goto(`/oauth/consent?client_id=${client_id}&scope=openid`)
        expect(await namedTables(page)).toEqual(['quotes'])
        expect(await page.content()).not.toContain('suppliers')
      })

      await test.step('APP-AUTH-OAUTH-SERVER-078: the screen names every table the account reaches and every manual automation it may start', async () => {
        await startServerWithSchema(QUOTE_DESK_WITH_AUTOMATIONS_APP, {
          freshDatabase: true,
          env: { MCP_ENABLED: 'true' },
        })
        const { client_id } = await oauthClient.registerClient({
          clientName: 'Claude',
          redirectUris: [LOOPBACK_CALLBACK],
          applicationType: 'native',
          tokenEndpointAuthMethod: 'none',
        })
        await createAuthenticatedMember({ email: 'hugo@atelier-nord.example' })
        await page.goto(`/oauth/consent?client_id=${client_id}&scope=openid`)
        expect(await namedTables(page)).toEqual(['quotes', 'receipts'])
        await expect(
          page.getByTestId('oauth-consent-automations').getByRole('listitem')
        ).toHaveText(['send-quote-reminders'])
        const html = await page.content()
        expect(html).not.toContain('close-the-books')
        expect(html).not.toContain('payroll')
        expect(html).not.toContain('suppliers')
      })

      await test.step('APP-AUTH-OAUTH-SERVER-081: with MCP on over the stdio transport, no AI tool is served over HTTP and the consent screen names no table and no automation', async () => {
        await startServerWithSchema(QUOTE_DESK_WITH_AUTOMATIONS_APP, {
          freshDatabase: true,
          env: { MCP_ENABLED: 'true', MCP_TRANSPORT: 'stdio' },
        })
        const { client_id } = await oauthClient.registerClient({
          clientName: 'Claude',
          redirectUris: [LOOPBACK_CALLBACK],
          applicationType: 'native',
          tokenEndpointAuthMethod: 'none',
        })
        await createAuthenticatedMember({ email: 'hugo@atelier-nord.example' })
        expect((await request.post('/mcp', { data: {} })).status()).toBe(404)
        await page.goto(`/oauth/consent?client_id=${client_id}&scope=openid`)
        await expect(page.getByTestId('oauth-consent-account')).toContainText(
          'hugo@atelier-nord.example'
        )
        await expect(page.locator('#oauth-consent-allow')).toBeVisible()
        expect(await namedTables(page)).toEqual([])
        await expect(page.getByTestId('oauth-consent-automations')).toHaveCount(0)
        expect(await page.content()).not.toContain('send-quote-reminders')
      })

      // ── The organisation a client works in: an app serving several, on each database
      for (const dialect of ['sqlite', 'postgres'] as const) {
        const scene = await startTenantApp(STUDIOS_APP, {
          databaseEngine: dialect,
          freshDatabase: true,
          people: ['ownerA', 'memberA', 'ownerB', 'both', 'none', 'adminOwner'],
          env: MCP_ON,
        })
        await fileDealInEach(scene)

        await test.step(`APP-AUTH-OAUTH-SERVER-083: the screen names her one organisation or lets her choose, and the token reads that one (${dialect})`, async () => {
          await expectOrganizationChosenAtConsent(scene, page, oauthClient)
        })

        await test.step(`APP-AUTH-OAUTH-SERVER-084: a connection keeps its organisation through a refresh, and her connected apps name it (${dialect})`, async () => {
          await expectConnectionKeepsItsOrganization(scene, page, oauthClient)
        })

        await test.step(`APP-AUTH-OAUTH-SERVER-086: a consent for an organisation that is not hers sends no code, and a person of none has nothing to allow (${dialect})`, async () => {
          await expectConsentKeepsToHerOrganizations(scene, page, oauthClient)
        })

        await test.step(`APP-AUTH-OAUTH-SERVER-085: leaving the organisation, then its closing, ends the clients connected to it and no other (${dialect})`, async () => {
          await expectConnectionsEndWithAccess(scene, oauthClient)
        })

        await test.step(`APP-AUTH-OAUTH-SERVER-088: and it does so when it asks as the console does (${dialect})`, async () => {
          await expectStaffConnectionKeepsToItInTheConsole(scene, oauthClient)
        })

        // Last on this scene: it ends the administrator's membership.
        await test.step(`APP-AUTH-OAUTH-SERVER-087: a client of an administrator keeps to the organisation it names (${dialect})`, async () => {
          await expectStaffConnectionKeepsToItsOrganization(scene, executeQuery, oauthClient)
        })

        // Rebooted: they need a table only the owner of an organisation reads
        const contracts = await startTenantApp(STUDIOS_WITH_CONTRACTS_APP, {
          databaseEngine: dialect,
          freshDatabase: true,
          people: ['ownerA', 'ownerB', 'both'],
          env: MCP_ON,
        })
        await fileDealInEach(contracts)

        // First on this scene: she has no other connection yet.
        await test.step(`APP-AUTH-OAUTH-SERVER-090: her connected apps say what each connection reaches in its own organisation (${dialect})`, async () => {
          await expectRowsSayWhatEachReaches(contracts, page, oauthClient)
        })

        await test.step(`APP-AUTH-OAUTH-SERVER-089: the tables named follow the organisation chosen, and the token is offered those alone (${dialect})`, async () => {
          await expectListFollowsTheOrganization(contracts, page, oauthClient)
        })
      }
    }
  )
})
