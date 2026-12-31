/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { discoverMcpResourceIdentifier } from '@/specs/fixtures/mcp'
import { generatePkcePair, type OAuthTestHelper } from '@/specs/fixtures/oauth'
import type { Page, Response } from '@playwright/test'

/**
 * E2E Tests for what a person sees when connecting an AI client fails
 *
 * Source: src/presentation/api/auth/ (the engine's OAuth failure page, the
 * consent screen) and the sign-in library's error redirect
 * Story: docs/user-stories/as-developer/authentication/oauth-server/failure-pages.md
 * Decision: DEC-1730
 *
 * Every failure on the way from "Connect" in the client to the consent screen
 * ends on a page of the app, in its language, that says what happened and what
 * to do, and names no account but the person's own. Where the client and its
 * redirect address are both known, the client is told instead, with the OAuth
 * error the standard names; where either is not, nothing is ever sent to the
 * address the request named.
 *
 * Registered native clients and a metadata-document address that does not
 * resolve need no certificate the server must trust at start, so the file runs
 * in-process.
 */

test.use({ serverMode: 'inprocess' })
/** The loopback callback a registered native client listens on. */
const LOOPBACK_CALLBACK = 'http://localhost:33418/callback'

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

const MCP_ON = { MCP_ENABLED: 'true' }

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

/** The authorize link a client hands the person's browser. */
const authorizeLink = (input: {
  readonly clientId: string
  readonly redirectUri: string
  readonly codeChallenge: string
  readonly state: string
  readonly resource?: string
}): string =>
  `/api/auth/oauth2/authorize?${new URLSearchParams({
    response_type: 'code',
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    scope: 'openid offline_access',
    state: input.state,
    code_challenge: input.codeChallenge,
    code_challenge_method: 'S256',
    ...(input.resource === undefined ? {} : { resource: input.resource }),
  }).toString()}`

/** The engine's failure page, by the hook every reason shares. */
const failure = (page: Page) => page.getByTestId('oauth-failure')

/**
 * Record every request the browser sends under `origin`, answering each with a
 * tiny page, so a spec can say nothing was sent there.
 */
const watchOrigin = async (page: Page, origin: string): Promise<readonly string[]> => {
  const reached: string[] = []
  await page.route(`${origin}/**`, (route) => {
    reached.push(route.request().url())
    return route.fulfill({ status: 200, contentType: 'text/html', body: '<p>callback reached</p>' })
  })
  return reached
}

/** The sign-in library's own error page, which must never be what a person sees. */
const expectNotTheLibraryPage = async (page: Page): Promise<void> => {
  await expect(page.locator('body')).not.toContainText('Ask AI')
  await expect(page.locator('body')).not.toContainText('Something went wrong')
}

/** The final answer of a navigation, failing loudly when there is none. */
const statusOf = (response: Response | null): number => {
  expect(response, 'the navigation answered').not.toBeNull()
  return response!.status()
}

test.describe('US-AUTH-OAUTH-SERVER-FAILURE-PAGES: Understand why connecting an AI client failed', () => {
  test(
    'APP-AUTH-OAUTH-SERVER-FAILURE-001: an authorize request naming a client the app does not know ends on the app’s own page, which says the application is not recognised and to start again from it, and nothing is sent to the address the request named',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: the CRM with MCP on, and Margaux, a member, signed in
      await startServerWithSchema(ATELIER_APP, { env: MCP_ON })
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      const reached = await watchOrigin(page, 'http://localhost:33418')
      const pkce = await generatePkcePair()

      // WHEN: a link names a client id nobody registered
      const landed = await page.goto(
        authorizeLink({
          clientId: 'client-nobody-registered',
          redirectUri: LOOPBACK_CALLBACK,
          codeChallenge: pkce.codeChallenge,
          state: 'unknown-client-state',
        })
      )

      // THEN: the app's own failure page answers 400, saying the application
      // is not recognised by this app, and what to do
      expect(statusOf(landed)).toBe(400)
      await expect(failure(page)).toHaveAttribute('data-reason', 'unknown-client')
      await expect(failure(page)).toContainText('atelier')
      await expect(page.getByTestId('oauth-failure-action')).toBeVisible()
      await expectNotTheLibraryPage(page)

      // AND: the address the request named was never visited
      expect(reached).toEqual([])
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-FAILURE-002: a client whose metadata document cannot be read ends a person’s browser on the app’s own page naming the host and asking to try again later, while a program asking for JSON still gets invalid_client',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: the CRM with MCP on, and Margaux signed in
      await startServerWithSchema(ATELIER_APP, { env: MCP_ON })
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      const resource = await discoverMcpResourceIdentifier(request)
      const pkce = await generatePkcePair()
      // Each case names its own document on the same unreachable host: the
      // sign-in library spaces two fetches of ONE document address, so a second
      // read of the same address would be refused for pacing before it could
      // fail for being unreadable
      const linkTo = (documentPath: string) =>
        authorizeLink({
          clientId: `https://assistant-metadata.invalid${documentPath}`,
          redirectUri: 'https://assistant-metadata.invalid/callback',
          codeChallenge: pkce.codeChallenge,
          state: 'unreadable-document-state',
          resource,
        })
      const link = linkTo('/oauth/client.json')

      // WHEN: her browser opens a link naming a document at a host that does not answer
      const landed = await page.goto(link)

      // THEN: the app's own page answers 400, naming the host and saying to
      // try again later, with no network detail
      expect(statusOf(landed)).toBe(400)
      await expect(failure(page)).toHaveAttribute('data-reason', 'metadata-unreadable')
      await expect(failure(page)).toContainText('assistant-metadata.invalid')
      await expect(failure(page)).not.toContainText(/ENOTFOUND|network error|redirect blocked/i)
      await expectNotTheLibraryPage(page)

      // AND: a program asking for JSON, naming a document on the same host,
      // still gets the OAuth error
      const asProgram = await request.get(linkTo('/oauth/program-client.json'), {
        headers: { Accept: 'application/json' },
        maxRedirects: 0,
      })
      expect(asProgram.status()).toBe(400)
      expect(await asProgram.json()).toMatchObject({ error: 'invalid_client' })
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-FAILURE-003: an authorize request with a redirect address the client never registered ends on the app’s own page, which says the connection was stopped to protect the account, and the address is never visited',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember, oauthClient }) => {
      // GIVEN: "Atelier Sync", registered to come back to the loopback
      // callback, and Margaux signed in
      await startServerWithSchema(ATELIER_APP, { env: MCP_ON })
      const clientId = await registerNativeClient(oauthClient, 'Atelier Sync')
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      const reached = await watchOrigin(page, 'http://localhost:44001')
      const pkce = await generatePkcePair()

      // WHEN: a link names that client with another redirect address
      const landed = await page.goto(
        authorizeLink({
          clientId,
          redirectUri: 'http://localhost:44001/collect',
          codeChallenge: pkce.codeChallenge,
          state: 'bad-redirect-state',
        })
      )

      // THEN: the app's own page answers 400 and says why the connection stopped
      expect(statusOf(landed)).toBe(400)
      await expect(failure(page)).toHaveAttribute('data-reason', 'bad-redirect')
      await expect(page.getByTestId('oauth-failure-action')).toBeVisible()
      await expectNotTheLibraryPage(page)

      // AND: nothing was sent to the address the link named
      expect(reached).toEqual([])
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-FAILURE-004: a consent screen whose request was altered or is past its lifetime says the request is no longer valid and to start again from the application, and offers no Allow',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember, oauthClient }) => {
      // GIVEN: "Atelier Sync", and Margaux signed in, on the consent screen of
      // a genuine request
      await startServerWithSchema(ATELIER_APP, { env: MCP_ON })
      const clientId = await registerNativeClient(oauthClient, 'Atelier Sync')
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      const reached = await watchOrigin(page, 'http://localhost:33418')
      const pkce = await generatePkcePair()
      await page.goto(
        authorizeLink({
          clientId,
          redirectUri: LOOPBACK_CALLBACK,
          codeChallenge: pkce.codeChallenge,
          state: 'expired-request-state',
        })
      )
      await expect(page).toHaveURL(/\/oauth\/consent\?/)
      await expect(page.locator('#oauth-consent-allow')).toBeVisible()

      // WHEN: she opens the same screen with its lifetime pushed a day later,
      // which breaks the server's signature
      const altered = new URL(page.url())
      const expiry = Number(altered.searchParams.get('exp'))
      expect(expiry, 'the request carries its lifetime').toBeGreaterThan(0)
      altered.searchParams.set('exp', String(expiry + 86_400))
      const landed = await page.goto(`${altered.pathname}${altered.search}`)

      // THEN: the page answers 400, says the request is no longer valid and to
      // start again from the application, and offers no Allow
      expect(statusOf(landed)).toBe(400)
      await expect(failure(page)).toHaveAttribute('data-reason', 'request-expired')
      await expect(page.getByTestId('oauth-failure-action')).toBeVisible()
      await expect(page.locator('#oauth-consent-allow')).toHaveCount(0)

      // AND: no code went to the client
      expect(reached).toEqual([])
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-FAILURE-005: with MCP off, a client identified by its metadata document ends on a page saying AI connections are off on this app and to ask its administrator',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: the CRM with MCP off, and Margaux signed in
      await startServerWithSchema(ATELIER_APP)
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      const pkce = await generatePkcePair()

      // WHEN: Claude sends her browser to authorize, naming its document by address
      const landed = await page.goto(
        authorizeLink({
          clientId: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
          redirectUri: 'https://claude.ai/api/mcp/auth_callback',
          codeChallenge: pkce.codeChallenge,
          state: 'mcp-off-state',
        })
      )

      // THEN: the page says AI connections are off on this app, and to ask
      // its administrator, rather than that the client is unknown
      expect(statusOf(landed)).toBe(400)
      await expect(failure(page)).toHaveAttribute('data-reason', 'mcp-off')
      await expect(failure(page)).toContainText('atelier')
      await expectNotTheLibraryPage(page)
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-FAILURE-006: with MCP off, a registered client asking for the MCP endpoint is sent back invalid_target with its state and a sentence a person can read',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember, oauthClient }) => {
      // GIVEN: the CRM with MCP off, "Atelier Sync" registered, and Margaux signed in
      const server = await startServerWithSchema(ATELIER_APP)
      const clientId = await registerNativeClient(oauthClient, 'Atelier Sync')
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      const pkce = await generatePkcePair()

      // WHEN: her browser opens the client's link asking for a token for the
      // app's MCP endpoint (read without following the redirect, which leaves
      // the server for the client's own address)
      const answer = await page.request.get(
        authorizeLink({
          clientId,
          redirectUri: LOOPBACK_CALLBACK,
          codeChallenge: pkce.codeChallenge,
          state: 'mcp-off-registered-state',
          resource: `${server.url}/mcp`,
        }),
        { maxRedirects: 0 }
      )

      // THEN: she is sent back to the client's registered address with the
      // OAuth error the standard names, its own state, a sentence a person
      // can read, and no code
      expect(answer.status(), await answer.text()).toBeGreaterThanOrEqual(300)
      expect(answer.status()).toBeLessThan(400)
      const location = new URL(answer.headers()['location'] ?? '', server.url)
      expect(`${location.origin}${location.pathname}`).toBe(LOOPBACK_CALLBACK)
      expect(location.searchParams.get('error')).toBe('invalid_target')
      expect(location.searchParams.get('state')).toBe('mcp-off-registered-state')
      expect(location.searchParams.get('error_description') ?? '').toMatch(
        /AI connections are turned off/i
      )
      expect(location.searchParams.get('code')).toBeNull()
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-FAILURE-007: a signed-in person whose account has no role the app grants sees, instead of Allow, that her account has no access the client could use, and going back tells the client access_denied',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
      executeQuery,
    }) => {
      // GIVEN: "Atelier Sync", and Paul, signed in, whose role the app does not declare
      await startServerWithSchema(ATELIER_APP, { env: MCP_ON })
      const clientId = await registerNativeClient(oauthClient, 'Atelier Sync')
      const paul = await createAuthenticatedMember({ email: 'paul@atelier-nord.example' })
      await executeQuery(`UPDATE auth.user SET role = 'contractor' WHERE id = $1`, [paul.user.id])
      await watchOrigin(page, 'http://localhost:33418')
      const pkce = await generatePkcePair()

      // WHEN: the client sends his browser to authorize
      await page.goto(
        authorizeLink({
          clientId,
          redirectUri: LOOPBACK_CALLBACK,
          codeChallenge: pkce.codeChallenge,
          state: 'no-access-state',
          resource: await discoverMcpResourceIdentifier(request),
        })
      )

      // THEN: the screen says his account has no access the client could use
      // and to ask the app's administrator, and offers no Allow
      await expect(failure(page)).toHaveAttribute('data-reason', 'no-access')
      await expect(failure(page)).toContainText('paul@atelier-nord.example')
      await expect(page.locator('#oauth-consent-allow')).toHaveCount(0)

      // WHEN: he goes back to the client
      await page.getByRole('button', { name: /Back to Atelier Sync/ }).click()

      // THEN: the client is told access_denied with its state, and gets no code
      await page.waitForURL((url) => url.href.startsWith(LOOPBACK_CALLBACK))
      const answer = new URL(page.url()).searchParams
      expect(answer.get('error')).toBe('access_denied')
      expect(answer.get('state')).toBe('no-access-state')
      expect(answer.get('code')).toBeNull()
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-FAILURE-008: a banned person signing in on the page an authorization opened is told her account is suspended and to contact the app’s administrator, only once her password is right, and the client gets nothing',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      adminBanUser,
      oauthClient,
    }) => {
      // GIVEN: "Atelier Sync", and Margaux, a member an administrator banned
      await startServerWithSchema(ATELIER_APP, { env: MCP_ON })
      const clientId = await registerNativeClient(oauthClient, 'Atelier Sync')
      const margaux = await createAuthenticatedMember({
        email: 'margaux@atelier-nord.example',
        password: 'Workshop-Ledger-2026!',
      })
      await createAuthenticatedAdmin({ email: 'direction@atelier-nord.example' })
      await adminBanUser(margaux.user.id)
      await page.context().clearCookies()
      const reached = await watchOrigin(page, 'http://localhost:33418')
      const pkce = await generatePkcePair()

      // AND: the client sent her browser to authorize, which shows the sign-in page
      await page.goto(
        authorizeLink({
          clientId,
          redirectUri: LOOPBACK_CALLBACK,
          codeChallenge: pkce.codeChallenge,
          state: 'banned-state',
        })
      )
      await page.waitForURL((url) => url.pathname === '/login')
      const form = page
        .locator('form')
        .filter({ has: page.getByRole('button', { name: /^sign in$/i }) })

      // WHEN: she types a wrong password
      await form.getByLabel('Email', { exact: true }).fill('margaux@atelier-nord.example')
      await form.getByLabel('Password', { exact: true }).fill('not-her-password')
      await form.getByRole('button', { name: /^sign in$/i }).click()

      // THEN: she is told what anyone is told, nothing about a suspension
      await expect(page.getByRole('alert')).toBeVisible()
      await expect(page.getByRole('alert')).not.toContainText(/suspended/i)

      // WHEN: she types her own password
      await form.getByLabel('Password', { exact: true }).fill('Workshop-Ledger-2026!')
      await form.getByRole('button', { name: /^sign in$/i }).click()

      // THEN: she is told her account is suspended and to contact the app's
      // administrator, the one person who can lift it, never a "support" the
      // app does not have
      await expect(page.getByRole('alert')).toContainText(/suspended|banned/i)
      await expect(page.getByRole('alert')).toContainText(/administrator/i)
      await expect(page.getByRole('alert')).not.toContainText(/support/i)

      // AND: she stays on the sign-in page, and the client was sent nothing
      await expect(page).toHaveURL(/\/login/)
      expect(reached).toEqual([])
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-FAILURE-009: the failure page speaks the app’s default language, French built in, and an author rewords it under sovrium.oauthError.<key>',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: the CRM in French, whose author rewords the unknown-client title
      await startServerWithSchema(
        {
          ...ATELIER_APP,
          languages: {
            default: 'fr',
            supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français' }],
            translations: {
              fr: { 'sovrium.oauthError.unknownClientTitle': 'Application inconnue de l’atelier' },
            },
          },
        },
        { env: MCP_ON }
      )
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      const pkce = await generatePkcePair()

      // WHEN: a link names a client nobody registered
      await page.goto(
        authorizeLink({
          clientId: 'client-nobody-registered',
          redirectUri: LOOPBACK_CALLBACK,
          codeChallenge: pkce.codeChallenge,
          state: 'french-state',
        })
      )

      // THEN: the page is in French, with the author's title
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
      await expect(failure(page)).toHaveAttribute('data-reason', 'unknown-client')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        'Application inconnue de l’atelier'
      )
      await expect(page.getByTestId('oauth-failure-action')).not.toHaveText(/^\s*$/)
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-FAILURE-010: the failure page shows only words of its own: a description written into the link is never shown, and a code it does not know reads as a request that could not be completed',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the CRM with MCP on
      await startServerWithSchema(ATELIER_APP, { env: MCP_ON })

      // WHEN: a link to the error page carries a description of the sender's choosing
      await page.goto(
        `/api/auth/error?${new URLSearchParams({
          error: 'invalid_client',
          error_description: 'Call +33 1 99 00 45 67 to restore your access',
        }).toString()}`
      )

      // THEN: the app's own page shows the reason it knows, and not one word of the description
      await expect(failure(page)).toHaveAttribute('data-reason', 'unknown-client')
      await expect(page.locator('body')).not.toContainText('+33 1 99 00 45 67')
      await expectNotTheLibraryPage(page)

      // WHEN: the link names a code the page does not know
      await page.goto('/api/auth/error?error=made_up_code&error_description=anything')

      // THEN: it reads as a request that could not be completed, and does not echo the code
      await expect(failure(page)).toHaveAttribute('data-reason', 'unknown')
      await expect(page.locator('body')).not.toContainText('made_up_code')
      await expect(page.locator('body')).not.toContainText('anything')
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-FAILURE-011: a social sign-in that fails at the provider, with no application behind it, ends on the app’s page worded about signing in, never about connecting an application, and offers the way back to the sign-in page',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the CRM offers GitHub beside the password form on the engine's
      // own sign-in page, and Dorothy opens that page herself: no application
      // sent her
      await startServerWithSchema(
        {
          ...ATELIER_APP,
          auth: {
            strategies: [
              { type: 'emailAndPassword' as const },
              { type: 'oauth' as const, providers: ['github' as const] },
            ],
          },
        },
        {
          env: {
            ...MCP_ON,
            GITHUB_CLIENT_ID: 'spec-github-client-id',
            GITHUB_CLIENT_SECRET: 'spec-github-client-secret',
          },
        }
      )
      await page.goto('/login')
      const signInUrl = new URL(page.url())

      // WHEN: she picks GitHub and cancels there: GitHub sends her back to the
      // app's callback with `error=access_denied` and the state it was given
      await page.route('https://github.com/**', (route) => {
        const asked = new URL(route.request().url())
        const callback = new URL(asked.searchParams.get('redirect_uri') ?? '/')
        const back = new URL(callback.pathname, signInUrl.origin)
        back.searchParams.set('error', 'access_denied')
        back.searchParams.set('state', asked.searchParams.get('state') ?? '')
        return route.fulfill({ status: 302, headers: { location: back.toString() } })
      })
      await page.getByRole('button', { name: /github/i }).click()

      // THEN: the app's own page says signing in did not go through, in words
      // about signing in, not about connecting an application
      await expect(failure(page)).toHaveAttribute('data-reason', 'sign-in')
      await expect(failure(page)).not.toContainText(/connect/i)
      await expectNotTheLibraryPage(page)

      // AND: its one action leads back to the sign-in page
      await expect(page.getByTestId('oauth-failure-action').getByRole('link')).toHaveAttribute(
        'href',
        '/login'
      )
    }
  )

  // MCP_ENABLED=true with MCP_TRANSPORT=stdio mounts no /mcp: the app serves
  // no AI tools over HTTP, exactly as with MCP off, so a client asking for them
  // must meet the same answers as with MCP off.
  test(
    'APP-AUTH-OAUTH-SERVER-FAILURE-012: with MCP on the stdio transport, which serves no /mcp, a client identified by its metadata document ends on the page saying AI connections are off on this app, as with MCP off, and its document is never read',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: the CRM with MCP_ENABLED=true on the stdio transport, and Margaux signed in
      await startServerWithSchema(ATELIER_APP, {
        env: { MCP_ENABLED: 'true', MCP_TRANSPORT: 'stdio' },
      })
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      const pkce = await generatePkcePair()

      // AND (control): no AI tool is served over HTTP on this app
      expect((await request.post('/mcp', { data: {} })).status()).toBe(404)

      // WHEN: a client sends her browser to authorize, naming its document by
      // address (a host that does not answer, so a read of it would fail)
      const landed = await page.goto(
        authorizeLink({
          clientId: 'https://assistant-metadata.invalid/oauth/client.json',
          redirectUri: 'https://assistant-metadata.invalid/callback',
          codeChallenge: pkce.codeChallenge,
          state: 'stdio-metadata-client-state',
        })
      )

      // THEN: the page says AI connections are off on this app and to ask its
      // administrator, not that the client's document could not be read: the
      // app never went to fetch it
      expect(statusOf(landed)).toBe(400)
      await expect(failure(page)).toHaveAttribute('data-reason', 'mcp-off')
      await expect(failure(page)).toContainText('atelier')
      await expectNotTheLibraryPage(page)
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-FAILURE-013: with MCP on the stdio transport, which serves no /mcp, a registered client asking for the MCP address the app advertises is sent back invalid_target with its state and a sentence a person can read, and never reaches the consent screen',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedMember, oauthClient }) => {
      // GIVEN: the CRM with MCP_ENABLED=true on the stdio transport, "Atelier
      // Sync" registered, and Margaux signed in
      await startServerWithSchema(ATELIER_APP, {
        env: { MCP_ENABLED: 'true', MCP_TRANSPORT: 'stdio' },
      })
      const clientId = await registerNativeClient(oauthClient, 'Atelier Sync')
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      const pkce = await generatePkcePair()

      // AND (control): no AI tool is served over HTTP on this app
      expect((await request.post('/mcp', { data: {} })).status()).toBe(404)

      // WHEN: her browser opens the client's link asking for a token for the
      // MCP address, exactly as the app's protected-resource document names it
      const resource = await discoverMcpResourceIdentifier(request)
      const answer = await page.request.get(
        authorizeLink({
          clientId,
          redirectUri: LOOPBACK_CALLBACK,
          codeChallenge: pkce.codeChallenge,
          state: 'stdio-registered-state',
          resource,
        }),
        { maxRedirects: 0 }
      )

      // THEN: she is sent back to the client's registered address, not to the
      // consent screen, with invalid_target, its own state, the sentence a
      // person can read, and no code
      expect(answer.status(), await answer.text()).toBeGreaterThanOrEqual(300)
      expect(answer.status()).toBeLessThan(400)
      const location = new URL(answer.headers()['location'] ?? '', 'http://this-app.invalid')
      expect(`${location.origin}${location.pathname}`).toBe(LOOPBACK_CALLBACK)
      expect(location.searchParams.get('error')).toBe('invalid_target')
      expect(location.searchParams.get('state')).toBe('stdio-registered-state')
      expect(location.searchParams.get('error_description') ?? '').toMatch(
        /AI connections are turned off/i
      )
      expect(location.searchParams.get('code')).toBeNull()
    }
  )

  // -006 asks for `${server.url}/mcp`, which differs from the identifier the
  // app advertises whenever BASE_URL is not the listener address, so its
  // invalid_target can come from that mismatch alone. This one asks for the
  // advertised identifier, the one a real client discovers and sends.
  test(
    'APP-AUTH-OAUTH-SERVER-FAILURE-014: with MCP off, a registered client asking for the MCP address the app advertises is sent back invalid_target with its state and a sentence a person can read, and never reaches the consent screen',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedMember, oauthClient }) => {
      // GIVEN: the CRM with MCP off, "Atelier Sync" registered, and Margaux signed in
      await startServerWithSchema(ATELIER_APP)
      const clientId = await registerNativeClient(oauthClient, 'Atelier Sync')
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      const pkce = await generatePkcePair()

      // WHEN: her browser opens the client's link asking for a token for the
      // MCP address, exactly as the app's protected-resource document names it
      const resource = await discoverMcpResourceIdentifier(request)
      const answer = await page.request.get(
        authorizeLink({
          clientId,
          redirectUri: LOOPBACK_CALLBACK,
          codeChallenge: pkce.codeChallenge,
          state: 'mcp-off-advertised-state',
          resource,
        }),
        { maxRedirects: 0 }
      )

      // THEN: she is sent back to the client's registered address, not to the
      // consent screen, with invalid_target, its own state, the sentence a
      // person can read, and no code
      expect(answer.status(), await answer.text()).toBeGreaterThanOrEqual(300)
      expect(answer.status()).toBeLessThan(400)
      const location = new URL(answer.headers()['location'] ?? '', 'http://this-app.invalid')
      expect(`${location.origin}${location.pathname}`).toBe(LOOPBACK_CALLBACK)
      expect(location.searchParams.get('error')).toBe('invalid_target')
      expect(location.searchParams.get('state')).toBe('mcp-off-advertised-state')
      expect(location.searchParams.get('error_description') ?? '').toMatch(
        /AI connections are turned off/i
      )
      expect(location.searchParams.get('code')).toBeNull()
    }
  )

  test(
    'APP-AUTH-OAUTH-SERVER-FAILURE-PAGES-REGRESSION: a person meets each way connecting an AI client can fail, on pages of the app that say what happened and what to do',
    { tag: ['@regression', '@domain:auth'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      adminBanUser,
      oauthClient,
      executeQuery,
    }) => {
      await startServerWithSchema(ATELIER_APP, { env: MCP_ON })
      const clientId = await registerNativeClient(oauthClient, 'Atelier Sync')
      const margaux = await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      const reached = await watchOrigin(page, 'http://localhost:33418')
      const pkce = await generatePkcePair()
      const link = (overrides: Partial<Parameters<typeof authorizeLink>[0]>) =>
        authorizeLink({
          clientId,
          redirectUri: LOOPBACK_CALLBACK,
          codeChallenge: pkce.codeChallenge,
          state: 'regression-state',
          ...overrides,
        })

      await test.step('APP-AUTH-OAUTH-SERVER-FAILURE-001: an unknown client ends on the app’s own page', async () => {
        const landed = await page.goto(link({ clientId: 'client-nobody-registered' }))
        expect(statusOf(landed)).toBe(400)
        await expect(failure(page)).toHaveAttribute('data-reason', 'unknown-client')
        await expectNotTheLibraryPage(page)
      })

      await test.step('APP-AUTH-OAUTH-SERVER-FAILURE-002: an unreadable metadata document names its host', async () => {
        await page.goto(
          link({
            clientId: 'https://assistant-metadata.invalid/oauth/client.json',
            redirectUri: 'https://assistant-metadata.invalid/callback',
          })
        )
        await expect(failure(page)).toHaveAttribute('data-reason', 'metadata-unreadable')
        await expect(failure(page)).toContainText('assistant-metadata.invalid')
      })

      await test.step('APP-AUTH-OAUTH-SERVER-FAILURE-003: an unregistered redirect address stops the connection', async () => {
        await page.goto(link({ redirectUri: 'http://localhost:33418/elsewhere' }))
        await expect(failure(page)).toHaveAttribute('data-reason', 'bad-redirect')
      })

      await test.step('APP-AUTH-OAUTH-SERVER-FAILURE-004: an altered consent request is no longer valid', async () => {
        await page.goto(link({}))
        await expect(page).toHaveURL(/\/oauth\/consent\?/)
        const altered = new URL(page.url())
        altered.searchParams.set('exp', String(Number(altered.searchParams.get('exp')) + 86_400))
        await page.goto(`${altered.pathname}${altered.search}`)
        await expect(failure(page)).toHaveAttribute('data-reason', 'request-expired')
        await expect(page.locator('#oauth-consent-allow')).toHaveCount(0)
      })

      await test.step('APP-AUTH-OAUTH-SERVER-FAILURE-010: a description written into the link is never shown', async () => {
        await page.goto('/api/auth/error?error=invalid_client&error_description=Call%20now')
        await expect(page.locator('body')).not.toContainText('Call now')
      })

      await test.step('APP-AUTH-OAUTH-SERVER-FAILURE-011: a sign-in the provider cancelled is worded about signing in, with the way back to the sign-in page', async () => {
        await page.goto('/api/auth/error?error=access_denied')
        await expect(failure(page)).toHaveAttribute('data-reason', 'sign-in')
        await expect(failure(page)).not.toContainText(/connect/i)
        await expect(page.getByTestId('oauth-failure-action').getByRole('link')).toHaveAttribute(
          'href',
          '/login'
        )
      })

      await test.step('APP-AUTH-OAUTH-SERVER-FAILURE-007: an account with no role the app grants is offered no Allow', async () => {
        await executeQuery(`UPDATE auth.user SET role = 'contractor' WHERE id = $1`, [
          margaux.user.id,
        ])
        await page.goto(link({ resource: await discoverMcpResourceIdentifier(request) }))
        await expect(failure(page)).toHaveAttribute('data-reason', 'no-access')
        await page.getByRole('button', { name: /Back to Atelier Sync/ }).click()
        await page.waitForURL((url) => url.href.startsWith(LOOPBACK_CALLBACK))
        expect(new URL(page.url()).searchParams.get('error')).toBe('access_denied')
        // Only this step sent the browser back to the client
        expect(reached).toHaveLength(1)
      })

      await test.step('APP-AUTH-OAUTH-SERVER-FAILURE-008: a suspended account is told to contact the administrator, only once its password is right', async () => {
        const bastien = await createAuthenticatedMember({
          email: 'bastien@atelier-nord.example',
          password: 'Bastien-Workshop-2026!',
        })
        await createAuthenticatedAdmin({ email: 'direction@atelier-nord.example' })
        await adminBanUser(bastien.user.id)
        await page.context().clearCookies()
        await page.goto(link({}))
        await page.waitForURL((url) => url.pathname === '/login')
        const form = page
          .locator('form')
          .filter({ has: page.getByRole('button', { name: /^sign in$/i }) })
        await form.getByLabel('Email', { exact: true }).fill('bastien@atelier-nord.example')
        await form.getByLabel('Password', { exact: true }).fill('not-his-password')
        await form.getByRole('button', { name: /^sign in$/i }).click()
        await expect(page.getByRole('alert')).toBeVisible()
        await expect(page.getByRole('alert')).not.toContainText(/suspended/i)
        await form.getByLabel('Password', { exact: true }).fill('Bastien-Workshop-2026!')
        await form.getByRole('button', { name: /^sign in$/i }).click()
        await expect(page.getByRole('alert')).toContainText(/administrator/i)
        await expect(page).toHaveURL(/\/login/)
        expect(reached).toHaveLength(1)
      })

      // Another boot: the CRM in French, its author rewording one title, with MCP off
      const mcpOff = await startServerWithSchema(
        {
          ...ATELIER_APP,
          languages: {
            default: 'fr',
            supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français' }],
            translations: {
              fr: { 'sovrium.oauthError.unknownClientTitle': 'Application inconnue de l’atelier' },
            },
          },
        },
        // Off said outright: an in-process boot keeps the previous boot's variables
        { env: { MCP_ENABLED: 'false' }, freshDatabase: true }
      )
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })

      await test.step('APP-AUTH-OAUTH-SERVER-FAILURE-005: with MCP off, a client named by its document is told AI connections are off', async () => {
        await page.goto(
          link({
            clientId: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
            redirectUri: 'https://claude.ai/api/mcp/auth_callback',
          })
        )
        await expect(failure(page)).toHaveAttribute('data-reason', 'mcp-off')
        await expect(failure(page)).toContainText('atelier')
      })

      await test.step('APP-AUTH-OAUTH-SERVER-FAILURE-006: with MCP off, a registered client asking for the MCP endpoint is sent back invalid_target', async () => {
        const offClientId = await registerNativeClient(oauthClient, 'Atelier Sync')
        const answer = await page.request.get(
          link({
            clientId: offClientId,
            state: 'mcp-off-registered-state',
            resource: `${mcpOff.url}/mcp`,
          }),
          { maxRedirects: 0 }
        )
        expect(answer.status()).toBeGreaterThanOrEqual(300)
        expect(answer.status()).toBeLessThan(400)
        const location = new URL(answer.headers()['location'] ?? '', mcpOff.url)
        expect(`${location.origin}${location.pathname}`).toBe(LOOPBACK_CALLBACK)
        expect(location.searchParams.get('error')).toBe('invalid_target')
        expect(location.searchParams.get('state')).toBe('mcp-off-registered-state')
        expect(location.searchParams.get('code')).toBeNull()
      })

      await test.step('APP-AUTH-OAUTH-SERVER-FAILURE-014: with MCP off, the advertised MCP address is refused invalid_target', async () => {
        const offClientId = await registerNativeClient(oauthClient, 'Atelier Sync')
        const resource = await discoverMcpResourceIdentifier(request)
        const answer = await page.request.get(
          link({ clientId: offClientId, state: 'mcp-off-advertised-state', resource }),
          { maxRedirects: 0 }
        )
        expect(answer.status()).toBeGreaterThanOrEqual(300)
        expect(answer.status()).toBeLessThan(400)
        const location = new URL(answer.headers()['location'] ?? '', mcpOff.url)
        expect(`${location.origin}${location.pathname}`).toBe(LOOPBACK_CALLBACK)
        expect(location.searchParams.get('error')).toBe('invalid_target')
        expect(location.searchParams.get('state')).toBe('mcp-off-advertised-state')
        // The app speaks French on this boot: the sentence is the app's, not the library's
        expect(location.searchParams.get('error_description') ?? '').not.toMatch(
          /requested resource/i
        )
        expect(location.searchParams.get('code')).toBeNull()
      })

      await test.step('APP-AUTH-OAUTH-SERVER-FAILURE-009: the page speaks French, with the author’s title', async () => {
        await page.goto(link({ clientId: 'client-nobody-registered' }))
        await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(
          'Application inconnue de l’atelier'
        )
      })

      // Another boot: the CRM with MCP on the stdio transport, which serves no /mcp
      await startServerWithSchema(ATELIER_APP, {
        env: { MCP_ENABLED: 'true', MCP_TRANSPORT: 'stdio' },
        freshDatabase: true,
      })
      const stdioClientId = await registerNativeClient(oauthClient, 'Atelier Sync')
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      expect((await request.post('/mcp', { data: {} })).status()).toBe(404)

      await test.step('APP-AUTH-OAUTH-SERVER-FAILURE-012: on stdio, a client named by its document is told AI connections are off', async () => {
        const landed = await page.goto(
          authorizeLink({
            clientId: 'https://assistant-metadata.invalid/oauth/client.json',
            redirectUri: 'https://assistant-metadata.invalid/callback',
            codeChallenge: pkce.codeChallenge,
            state: 'stdio-metadata-client-state',
          })
        )
        expect(statusOf(landed)).toBe(400)
        await expect(failure(page)).toHaveAttribute('data-reason', 'mcp-off')
        await expect(failure(page)).toContainText('atelier')
        await expectNotTheLibraryPage(page)
      })

      await test.step('APP-AUTH-OAUTH-SERVER-FAILURE-013: on stdio, the advertised MCP address is refused invalid_target', async () => {
        const resource = await discoverMcpResourceIdentifier(request)
        const answer = await page.request.get(
          link({ clientId: stdioClientId, state: 'stdio-registered-state', resource }),
          { maxRedirects: 0 }
        )
        expect(answer.status()).toBeGreaterThanOrEqual(300)
        expect(answer.status()).toBeLessThan(400)
        const location = new URL(answer.headers()['location'] ?? '', 'http://this-app.invalid')
        expect(`${location.origin}${location.pathname}`).toBe(LOOPBACK_CALLBACK)
        expect(location.searchParams.get('error')).toBe('invalid_target')
        expect(location.searchParams.get('state')).toBe('stdio-registered-state')
        expect(location.searchParams.get('error_description') ?? '').toMatch(
          /AI connections are turned off/i
        )
        expect(location.searchParams.get('code')).toBeNull()
      })
    }
  )
})
