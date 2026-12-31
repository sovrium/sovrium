/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { latestRunIdOf, respondWithStepOutput } from '@/specs/fixtures/automations'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import {
  buildMcpRequestBody,
  buildMcpRequestHeaders,
  discoverMcpResourceIdentifier,
} from '@/specs/fixtures/mcp'
import { generatePkcePair } from '@/specs/fixtures/oauth'
import { createLocalOidcProvider, type LocalOidcProvider } from '@/specs/fixtures/sso-oidc-provider'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the sign-in client operators of the `auth` action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-AUTH-OAUTH-CLIENT
 * Source story: docs/user-stories/as-developer/automations/actions/auth/oauth-client.md
 * Schemas: src/domain/models/app/automations/actions/auth/ (register-oauth-client,
 * rotate-oauth-client-secret, delete-oauth-client)
 *
 * The app under test plays a platform whose OpenID Connect provider is the app's own OAuth
 * server. Its automations register, rotate and delete the client another app signs in through;
 * the spec then drives that client against the provider exactly as the other app would.
 */

const APP_REDIRECT = 'https://atelier-crm.cloud.example.com/api/auth/callback/sovrium-cloud'

/** A webhook automation running one auth operator, answering its output. */
const operatorAutomation = (
  name: string,
  operator: 'registerOAuthClient' | 'rotateOAuthClientSecret' | 'deleteOAuthClient',
  props: Readonly<Record<string, string>>
) => ({
  name,
  trigger: {
    type: 'webhook' as const,
    method: 'POST' as const,
    auth: { type: 'bearer' as const, token: '$env.PLATFORM_WEBHOOK_TOKEN' },
  },
  actions: [
    { name: 'client', type: 'auth' as const, operator, props },
    respondWithStepOutput('{{steps.client}}'),
  ],
})

/** The platform app: its own sign-in, and the three client automations. */
/**
 * The token the platform's backend presents to these webhooks: a sign-in
 * client is managed only by an automation whose start authenticates its caller.
 */
const PLATFORM_WEBHOOK_TOKEN = 'plt_4b8e1c7a92d05f36e1a0'
const PLATFORM_HEADERS = { Authorization: `Bearer ${PLATFORM_WEBHOOK_TOKEN}` } as const
const PLATFORM_ENV = [
  { key: 'PLATFORM_WEBHOOK_TOKEN', required: false, default: PLATFORM_WEBHOOK_TOKEN },
]

const PLATFORM_APP = {
  name: 'cloud-platform',
  env: PLATFORM_ENV,
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  automations: [
    operatorAutomation('register-client', 'registerOAuthClient', {
      name: '{{trigger.data.slug}}',
      redirectUri: '{{trigger.data.redirectUri}}',
    }),
    operatorAutomation('rotate-client', 'rotateOAuthClientSecret', {
      clientId: '{{trigger.data.clientId}}',
    }),
    operatorAutomation('delete-client', 'deleteOAuthClient', {
      clientId: '{{trigger.data.clientId}}',
    }),
  ],
}

interface RegisteredClient {
  readonly clientId: string
  readonly clientSecret: string
}

/** An app holding one or more automations, written to a file for `sovrium validate`; its output. */
const validateApp = async (
  automations: readonly unknown[],
  extra: Readonly<Record<string, unknown>> = {}
): Promise<{ readonly exitCode: number | null; readonly output: string }> => {
  const file = await createTempConfigFile(
    JSON.stringify({
      name: 'cloud-platform',
      env: PLATFORM_ENV,
      auth: { strategies: [{ type: 'emailAndPassword' }] },
      ...extra,
      automations,
    }),
    'json'
  )
  try {
    const result = await captureCliCommand('validate', [file])
    return { exitCode: result.exitCode, output: `${result.stdout}\n${result.stderr}` }
  } finally {
    await cleanupTempConfigFile(file)
  }
}

/** One automation whose only start is `trigger`, running one sign-in client step. */
const clientStepBehind = (
  name: string,
  trigger: Readonly<Record<string, unknown>>,
  operator:
    'registerOAuthClient' | 'rotateOAuthClientSecret' | 'deleteOAuthClient' = 'registerOAuthClient'
) => ({
  name,
  trigger,
  actions: [
    {
      name: 'client',
      type: 'auth',
      operator,
      props:
        operator === 'registerOAuthClient'
          ? { name: '{{trigger.data.slug}}', redirectUri: '{{trigger.data.redirectUri}}' }
          : { clientId: '{{trigger.data.clientId}}' },
    },
  ],
})

/** A webhook trigger that checks no credential. */
const OPEN_WEBHOOK = { type: 'webhook', method: 'POST' } as const
/** A webhook trigger checking the platform's shared token. */
const TOKEN_WEBHOOK = {
  type: 'webhook',
  method: 'POST',
  auth: { type: 'bearer', token: '$env.PLATFORM_WEBHOOK_TOKEN' },
} as const

/** A person the company directory vouches for. */
const DIRECTORY_PERSON = {
  sub: 'directory|00u1yasmine',
  email: 'yasmine.haddad@cloud-platform.example',
  name: 'Yasmine Haddad',
  email_verified: true,
} as const

/** How many sign-in clients the provider holds. */
const clientCount = async (executeQuery: ExecuteQueryFn): Promise<number> =>
  Number(
    (
      (await executeQuery('SELECT count(*)::int AS c FROM auth.oauth_client')).rows[0] as {
        c: number
      }
    ).c
  )

/** The platform with single sign-on through its company directory, beside the client automations. */
const ssoPlatformApp = (provider: LocalOidcProvider) =>
  ({
    ...PLATFORM_APP,
    env: [...PLATFORM_ENV, { key: 'DIRECTORY_CLIENT_SECRET' }],
    auth: {
      strategies: [{ type: 'emailAndPassword' as const, requireEmailVerification: false }],
      defaultRole: 'member',
      sso: [
        {
          id: 'directory',
          type: 'oidc' as const,
          label: 'Sign in with the company directory',
          domains: ['cloud-platform.example'],
          oidc: {
            issuer: provider.issuer,
            clientId: provider.clientId,
            clientSecret: '$env.DIRECTORY_CLIENT_SECRET',
          },
        },
      ],
    },
  }) as const

/**
 * Starts atelier-crm's sign-in with no session, signs in through single
 * sign-on carrying the provider's signed authorization request, and returns
 * the address the browser is finally sent to.
 */
const signInThroughSingleSignOn = async (
  page: Page,
  client: RegisteredClient,
  redirectUri: string
): Promise<URL> => {
  const pkce = await generatePkcePair()
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: client.clientId,
    redirect_uri: redirectUri,
    scope: 'openid email profile',
    state: 'atelier-crm-state-71',
    code_challenge: pkce.codeChallenge,
    code_challenge_method: 'S256',
  })
  const authorize = await page.request.get(`/api/auth/oauth2/authorize?${params.toString()}`, {
    maxRedirects: 0,
  })
  const signedQuery = new URL(
    authorize.headers()['location'] ?? '',
    page.url() || 'http://app.invalid'
  ).search.slice(1)
  expect(signedQuery, 'authorize sent no signed request to the sign-in page').toContain('sig=')
  const start = await page.request.post('/api/auth/sign-in/sso', {
    data: { providerId: 'directory', callbackURL: '/', oauth_query: signedQuery },
  })
  expect(start.status(), await start.text()).toBe(200)
  const { url } = (await start.json()) as { readonly url: string }
  const returned = page.waitForRequest((sent) => sent.url().startsWith(redirectUri), {
    timeout: 15_000,
  })
  await page.goto(url).catch(() => undefined)
  return new URL((await returned).url())
}

/** Register a client for `atelier-crm` through the platform's automation. */
const registerClient = async (
  request: APIRequestContext,
  redirectUri: string = APP_REDIRECT
): Promise<RegisteredClient> => {
  const response = await request.post('/api/automations/register-client/webhook', {
    headers: PLATFORM_HEADERS,
    data: { slug: 'atelier-crm', redirectUri },
  })
  expect(response.status(), await response.text()).toBe(200)
  const { output } = (await response.json()) as { readonly output?: Partial<RegisteredClient> }
  expect(output?.clientId, 'registerOAuthClient answered no clientId').toBeTruthy()
  expect(output?.clientSecret, 'registerOAuthClient answered no clientSecret').toBeTruthy()
  return { clientId: String(output?.clientId), clientSecret: String(output?.clientSecret) }
}

/** The authorize request the other app makes, not followed: where it sends the browser. */
const authorize = async (
  request: APIRequestContext,
  params: Readonly<Record<string, string>>
): Promise<{ readonly status: number; readonly location: URL | null }> => {
  const response = await request.get(
    `/api/auth/oauth2/authorize?${new URLSearchParams(params).toString()}`,
    { maxRedirects: 0 }
  )
  const header = response.headers()['location']
  return {
    status: response.status(),
    location: header === undefined ? null : new URL(header, 'http://app.invalid'),
  }
}

/** The code the authorize request returned to `redirectUri`, or `null`. */
const codeReturnedTo = (
  outcome: { readonly location: URL | null },
  redirectUri: string
): string | null => {
  const { location } = outcome
  if (location === null) return null
  if (`${location.origin}${location.pathname}` !== redirectUri) return null
  return location.searchParams.get('code')
}

/** A full authorize request for `client` with a fresh PKCE pair. */
const pkceAuthorize = async (
  request: APIRequestContext,
  client: RegisteredClient,
  extra: Readonly<Record<string, string>> = {}
) => {
  const pkce = await generatePkcePair()
  const outcome = await authorize(request, {
    response_type: 'code',
    client_id: client.clientId,
    redirect_uri: APP_REDIRECT,
    scope: 'openid email profile',
    state: 'atelier-crm-state-71',
    code_challenge: pkce.codeChallenge,
    code_challenge_method: 'S256',
    ...extra,
  })
  return { outcome, codeVerifier: pkce.codeVerifier }
}

/** Exchange a code at the token endpoint; the raw answer. */
const exchange = (
  request: APIRequestContext,
  client: RegisteredClient,
  grant: {
    readonly code: string
    readonly codeVerifier: string
    readonly extra?: Readonly<Record<string, string>>
  }
) =>
  request.post('/api/auth/oauth2/token', {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    data: new URLSearchParams({
      grant_type: 'authorization_code',
      code: grant.code,
      redirect_uri: APP_REDIRECT,
      client_id: client.clientId,
      client_secret: client.clientSecret,
      code_verifier: grant.codeVerifier,
      ...grant.extra,
    }).toString(),
  })

/** Sign the client's user in end to end; the token answer, or `null` when refused. */
const signInThroughClient = async (
  request: APIRequestContext,
  client: RegisteredClient,
  extra: Readonly<Record<string, string>> = {}
): Promise<{ readonly access_token: string; readonly id_token?: string } | null> => {
  const { outcome, codeVerifier } = await pkceAuthorize(request, client, extra)
  const code = codeReturnedTo(outcome, APP_REDIRECT)
  if (code === null) return null
  const response = await exchange(request, client, { code, codeVerifier, extra })
  if (response.status() !== 200) return null
  return (await response.json()) as { readonly access_token: string; readonly id_token?: string }
}

/** The stored row of a client. */
const clientRow = async (executeQuery: ExecuteQueryFn, clientId: string) => {
  const result = await executeQuery(
    'SELECT client_id, name, redirect_uris, grant_types, response_types, scopes, skip_consent, require_pkce, public FROM auth.oauth_client WHERE client_id = $1',
    [clientId]
  )
  return result.rows[0] as
    | {
        readonly client_id: string
        readonly name: string | null
        readonly redirect_uris: readonly string[]
        readonly grant_types: readonly string[] | null
        readonly response_types: readonly string[] | null
        readonly scopes: readonly string[] | null
        readonly skip_consent: boolean | null
        readonly require_pkce: boolean | null
        readonly public: boolean | null
      }
    | undefined
}

/** POST a JSON-RPC discovery to `/mcp` with `token` as the bearer; the status. */
const mcpStatusWith = async (request: APIRequestContext, token: string): Promise<number> => {
  const response = await request.post('/mcp', {
    headers: { ...buildMcpRequestHeaders('server/discover', {}), Authorization: `Bearer ${token}` },
    data: buildMcpRequestBody(1, 'server/discover', {}),
  })
  return response.status()
}

test.describe('US-AUTOMATIONS-ACTIONS-AUTH-OAUTH-CLIENT: Register, rotate and delete a sign-in client', () => {
  test(
    'APP-AUTOMATION-AUTH-OAUTH-CLIENT-001: registerOAuthClient registers a confidential client that skips consent, requires PKCE and uses the authorization code only, for exactly one address',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the platform app, whose automation registers a client for a new app
      await startServerWithSchema(PLATFORM_APP)

      // WHEN: the automation runs for atelier-crm
      const client = await registerClient(request)

      // THEN: the stored client is the fixed shape, for exactly that address
      const row = await clientRow(executeQuery, client.clientId)
      expect(row).toBeDefined()
      expect(row?.name).toBe('atelier-crm')
      expect(row?.redirect_uris).toEqual([APP_REDIRECT])
      expect(row?.grant_types).toEqual(['authorization_code'])
      expect(row?.response_types).toEqual(['code'])
      expect([...(row?.scopes ?? [])].sort()).toEqual(['email', 'openid', 'profile'])
      expect(row?.skip_consent).toBe(true)
      expect(row?.require_pkce).toBe(true)
      expect(row?.public).not.toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-AUTH-OAUTH-CLIENT-002: the registered client signs a user in with no consent screen and receives an ID token and the user’s email, name and id',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, oauthClient }) => {
      // GIVEN: a client registered for atelier-crm, and a platform user signed in
      await startServerWithSchema(PLATFORM_APP)
      const client = await registerClient(request)
      const { user } = await createAuthenticatedUser({
        email: 'yasmine.haddad@atelier-crm.example',
        password: 'Cedre-Marine-34!',
        name: 'Yasmine Haddad',
      })

      // WHEN: atelier-crm sends her to authorize, with PKCE
      const { outcome, codeVerifier } = await pkceAuthorize(request, client)

      // THEN: she is sent straight back to atelier-crm with a code and its state — no consent page
      const code = codeReturnedTo(outcome, APP_REDIRECT)
      expect(code, `authorize sent the browser to ${String(outcome.location)}`).toBeTruthy()
      expect(outcome.location?.searchParams.get('state')).toBe('atelier-crm-state-71')

      // WHEN: atelier-crm exchanges the code with its secret
      const response = await exchange(request, client, { code: code ?? '', codeVerifier })

      // THEN: it receives an ID token, and the user info names her
      expect(response.status()).toBe(200)
      const tokens = (await response.json()) as { access_token: string; id_token?: string }
      expect(tokens.id_token).toBeTruthy()
      const claims = await oauthClient.fetchUserInfo(tokens.access_token)
      expect(claims).toMatchObject({
        sub: user.id,
        email: 'yasmine.haddad@atelier-crm.example',
        name: 'Yasmine Haddad',
      })
    }
  )

  test(
    'APP-AUTOMATION-AUTH-OAUTH-CLIENT-003: the client is refused another return address, a request without PKCE, another grant and a scope beyond openid email profile',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a client registered for atelier-crm, and a platform user signed in
      await startServerWithSchema(PLATFORM_APP)
      const client = await registerClient(request)
      await createAuthenticatedUser({
        email: 'yasmine.haddad@atelier-crm.example',
        password: 'Cedre-Marine-34!',
        name: 'Yasmine Haddad',
      })

      // CONTROL: the request as registered returns a code
      expect(
        codeReturnedTo((await pkceAuthorize(request, client)).outcome, APP_REDIRECT)
      ).toBeTruthy()

      // WHEN: another return address is asked for — a longer path, a query, another host
      // THEN: no code is returned to it
      for (const redirectUri of [
        `${APP_REDIRECT}/../steal`,
        'https://atelier-crm.cloud.example.com/api/auth/callback/sovrium-cloud?next=/x',
        'https://collector.example.net/api/auth/callback/sovrium-cloud',
      ]) {
        const { outcome } = await pkceAuthorize(request, client, { redirect_uri: redirectUri })
        expect(outcome.location?.searchParams.get('code') ?? null, redirectUri).toBeNull()
      }

      // WHEN / THEN: no PKCE challenge returns no code
      const noPkce = await authorize(request, {
        response_type: 'code',
        client_id: client.clientId,
        redirect_uri: APP_REDIRECT,
        scope: 'openid email profile',
        state: 'atelier-crm-state-71',
      })
      expect(codeReturnedTo(noPkce, APP_REDIRECT)).toBeNull()

      // WHEN / THEN: a scope beyond openid email profile returns no code
      for (const scope of ['openid email profile offline_access', 'openid email profile admin']) {
        const { outcome } = await pkceAuthorize(request, client, { scope })
        expect(codeReturnedTo(outcome, APP_REDIRECT), scope).toBeNull()
      }

      // WHEN / THEN: the client_credentials grant is refused at the token endpoint
      const credentials = await request.post('/api/auth/oauth2/token', {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        data: new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: client.clientId,
          client_secret: client.clientSecret,
          scope: 'openid',
        }).toString(),
      })
      expect(credentials.status()).not.toBe(200)
    }
  )

  test(
    'APP-AUTOMATION-AUTH-OAUTH-CLIENT-004: a token the registered client obtains is refused by the MCP server, even when it asks for the MCP resource',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, oauthClient }) => {
      // GIVEN: the platform app with its MCP server on, and a platform user signed in
      await startServerWithSchema(PLATFORM_APP, {
        env: { MCP_ENABLED: 'true', MCP_AUTH_STRATEGY: 'oauth2' },
      })
      await createAuthenticatedUser({
        email: 'yasmine.haddad@atelier-crm.example',
        password: 'Cedre-Marine-34!',
        name: 'Yasmine Haddad',
      })
      const mcpResource = await discoverMcpResourceIdentifier(request)

      // CONTROL: an MCP client that registered itself gets a token /mcp accepts
      const mcpRedirect = 'http://127.0.0.1:33418/callback'
      const { client_id } = await oauthClient.registerClient({
        clientName: 'desktop-assistant',
        redirectUris: [mcpRedirect],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })
      const pkce = await generatePkcePair()
      const { code } = await oauthClient.getAuthorizationCodeWithPkce({
        clientId: client_id,
        redirectUri: mcpRedirect,
        scope: 'openid',
        codeChallenge: pkce.codeChallenge,
        codeChallengeMethod: 'S256',
        resource: mcpResource,
      })
      const mcpTokens = await oauthClient.exchangeCode({
        clientId: client_id,
        code,
        redirectUri: mcpRedirect,
        codeVerifier: pkce.codeVerifier,
        resource: mcpResource,
      })
      expect(await mcpStatusWith(request, mcpTokens.access_token)).toBe(200)

      // WHEN: a client the automation registered signs the same user in, asking
      // for the MCP resource, and then without asking for it
      const client = await registerClient(request)
      const withResource = await signInThroughClient(request, client, { resource: mcpResource })
      const withoutResource = await signInThroughClient(request, client)

      // THEN: the sign-in itself works, and no token it yields opens /mcp
      expect(withoutResource?.access_token).toBeTruthy()
      expect(await mcpStatusWith(request, withoutResource?.access_token ?? '')).toBe(401)
      if (withResource !== null) {
        expect(await mcpStatusWith(request, withResource.access_token)).toBe(401)
      }
    }
  )

  test(
    'APP-AUTOMATION-AUTH-OAUTH-CLIENT-005: rotateOAuthClientSecret replaces the secret, the old one stops working, and neither secret is written to the run record',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a registered client, and the platform's admin signed in
      await startServerWithSchema(PLATFORM_APP)
      await createAuthenticatedAdmin({
        email: 'nadia.benali@cloud-platform.example',
        password: 'Olivier-Phare-27!',
        name: 'Nadia Benali',
      })
      const client = await registerClient(request)

      // WHEN: the platform rotates the client's secret
      const response = await request.post('/api/automations/rotate-client/webhook', {
        headers: PLATFORM_HEADERS,
        data: { clientId: client.clientId },
      })
      expect(response.status()).toBe(200)
      const { output } = (await response.json()) as { output?: Partial<RegisteredClient> }

      // THEN: the client keeps its id and gets a new secret
      expect(output?.clientId).toBe(client.clientId)
      expect(output?.clientSecret).toBeTruthy()
      expect(output?.clientSecret).not.toBe(client.clientSecret)
      const rotated = { clientId: client.clientId, clientSecret: String(output?.clientSecret) }

      // AND: a code is exchanged with the new secret, and refused with the old one
      const first = await pkceAuthorize(request, client)
      const refused = await exchange(request, client, {
        code: codeReturnedTo(first.outcome, APP_REDIRECT) ?? '',
        codeVerifier: first.codeVerifier,
      })
      expect(refused.status()).not.toBe(200)
      expect(await signInThroughClient(request, rotated)).not.toBeNull()

      // AND: the recorded runs show the client id, the secret as ***, and neither secret
      for (const automation of ['register-client', 'rotate-client']) {
        const runId = await latestRunIdOf(request, automation)
        const detail = await (await request.get(`/api/automations/runs/${runId}`)).json()
        expect(detail.steps[0].output.clientId).toBe(client.clientId)
        expect(detail.steps[0].output.clientSecret).toBe('***')
        expect(JSON.stringify(detail)).not.toContain(client.clientSecret)
        expect(JSON.stringify(detail)).not.toContain(rotated.clientSecret)
      }
    }
  )

  test(
    'APP-AUTOMATION-AUTH-OAUTH-CLIENT-006: deleteOAuthClient deletes the client and its sign-in stops working, and an address that is not absolute https fails registerOAuthClient',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a registered client, and a platform user signed in
      await startServerWithSchema(PLATFORM_APP)
      const client = await registerClient(request)
      await createAuthenticatedUser({
        email: 'yasmine.haddad@atelier-crm.example',
        password: 'Cedre-Marine-34!',
        name: 'Yasmine Haddad',
      })
      expect(await signInThroughClient(request, client)).not.toBeNull()

      // WHEN: the platform deletes the client
      const response = await request.post('/api/automations/delete-client/webhook', {
        headers: PLATFORM_HEADERS,
        data: { clientId: client.clientId },
      })

      // THEN: it is gone, and signing in through it returns no code
      expect(response.status()).toBe(200)
      expect(((await response.json()) as { output?: unknown }).output).toMatchObject({
        clientId: client.clientId,
        deleted: true,
      })
      expect(await clientRow(executeQuery, client.clientId)).toBeUndefined()
      expect(
        codeReturnedTo((await pkceAuthorize(request, client)).outcome, APP_REDIRECT)
      ).toBeNull()

      // AND: deleting it again changes nothing and does not fail
      const again = await request.post('/api/automations/delete-client/webhook', {
        headers: PLATFORM_HEADERS,
        data: { clientId: client.clientId },
      })
      expect(((await again.json()) as { output?: unknown }).output).toMatchObject({
        clientId: client.clientId,
        deleted: false,
      })

      // WHEN: a client is registered for an address that is not absolute https
      const before = Number(
        (
          (await executeQuery('SELECT count(*)::int AS c FROM auth.oauth_client')).rows[0] as {
            c: number
          }
        ).c
      )
      for (const redirectUri of [
        'http://atelier-crm.cloud.example.com/api/auth/callback/sovrium-cloud',
        'https://atelier-crm.cloud.example.com/api/auth/callback/sovrium-cloud#x',
        '/api/auth/callback/sovrium-cloud',
      ]) {
        const refused = await request.post('/api/automations/register-client/webhook', {
          headers: PLATFORM_HEADERS,
          data: { slug: 'atelier-crm', redirectUri },
        })
        // THEN: the step fails and nothing is registered
        expect(refused.status(), redirectUri).not.toBe(200)
      }
      const after = Number(
        (
          (await executeQuery('SELECT count(*)::int AS c FROM auth.oauth_client')).rows[0] as {
            c: number
          }
        ).c
      )
      expect(after).toBe(before)
    }
  )

  test(
    'APP-AUTOMATION-AUTH-OAUTH-CLIENT-007: should sign a user in through a client registered on a loopback http address, for each loopback spelling',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: the platform app, and a platform user signed in
      await startServerWithSchema(PLATFORM_APP)
      await createAuthenticatedUser({
        email: 'yasmine.haddad@atelier-crm.example',
        password: 'Cedre-Marine-34!',
        name: 'Yasmine Haddad',
      })

      for (const redirectUri of [
        'http://localhost:4100/api/auth/callback/sovrium-cloud',
        'http://127.0.0.1:4100/api/auth/callback/sovrium-cloud',
        'http://[::1]:4100/api/auth/callback/sovrium-cloud',
      ]) {
        // WHEN: the platform registers a client for atelier-crm running on this machine
        const client = await registerClient(request, redirectUri)

        // AND: atelier-crm sends her to authorize with that exact address and PKCE
        const { outcome, codeVerifier } = await pkceAuthorize(request, client, {
          redirect_uri: redirectUri,
        })

        // THEN: she is sent back to that address with a code, not to an error page
        const code = codeReturnedTo(outcome, redirectUri)
        expect(code, `${redirectUri}: authorize sent ${String(outcome.location)}`).toBeTruthy()

        // WHEN: atelier-crm exchanges the code with its secret and the same address
        const response = await exchange(request, client, {
          code: code ?? '',
          codeVerifier,
          extra: { redirect_uri: redirectUri },
        })

        // THEN: it receives an ID token
        expect(response.status(), `${redirectUri}: ${await response.text()}`).toBe(200)
        expect(
          ((await response.json()) as { id_token?: string }).id_token,
          redirectUri
        ).toBeTruthy()
      }
    }
  )

  test(
    'APP-AUTOMATION-AUTH-OAUTH-CLIENT-008: should return a code to the exact loopback address only, and refuse to register a host that merely looks like loopback',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a client registered for atelier-crm on localhost port 4100, and a platform user signed in
      const registered = 'http://localhost:4100/api/auth/callback/sovrium-cloud'
      await startServerWithSchema(PLATFORM_APP)
      const client = await registerClient(request, registered)
      await createAuthenticatedUser({
        email: 'yasmine.haddad@atelier-crm.example',
        password: 'Cedre-Marine-34!',
        name: 'Yasmine Haddad',
      })

      // CONTROL: the address as registered returns a code
      const exact = await pkceAuthorize(request, client, { redirect_uri: registered })
      expect(codeReturnedTo(exact.outcome, registered), String(exact.outcome.location)).toBeTruthy()

      // WHEN: another port, another loopback spelling or another path is asked for
      // THEN: no code is returned to it
      for (const redirectUri of [
        'http://localhost:4199/api/auth/callback/sovrium-cloud',
        'http://localhost/api/auth/callback/sovrium-cloud',
        'http://127.0.0.1:4100/api/auth/callback/sovrium-cloud',
        'http://localhost:4100/api/auth/callback/sovrium-cloud/next',
        'https://localhost:4100/api/auth/callback/sovrium-cloud',
      ]) {
        const { outcome } = await pkceAuthorize(request, client, { redirect_uri: redirectUri })
        expect(outcome.location?.searchParams.get('code') ?? null, redirectUri).toBeNull()
      }

      // WHEN: a client is registered on hosts that only look like loopback
      const count = async () =>
        Number(
          (
            (await executeQuery('SELECT count(*)::int AS c FROM auth.oauth_client')).rows[0] as {
              c: number
            }
          ).c
        )
      const before = await count()
      for (const redirectUri of [
        'http://localhost.atelier-crm.example/api/auth/callback/sovrium-cloud',
        'http://app.localhost:4100/api/auth/callback/sovrium-cloud',
        'http://127.0.0.2:4100/api/auth/callback/sovrium-cloud',
        'http://atelier@localhost:4100/api/auth/callback/sovrium-cloud',
        'http://localhost:4100@collector.example.net/api/auth/callback/sovrium-cloud',
      ]) {
        const refused = await request.post('/api/automations/register-client/webhook', {
          headers: PLATFORM_HEADERS,
          data: { slug: 'atelier-crm', redirectUri },
        })
        // THEN: the step fails and nothing is registered
        expect(refused.status(), redirectUri).not.toBe(200)
      }
      expect(await count()).toBe(before)
    }
  )

  test(
    'APP-AUTOMATION-AUTH-OAUTH-CLIENT-009: should return a code to a loopback client when the person signs in through single sign-on on the way',
    { tag: ['@spec', '@domain:automations'] },
    async ({ page, request, startServerWithSchema }) => {
      const provider = await createLocalOidcProvider()
      try {
        // GIVEN: a platform whose people sign in through the company directory, and a client
        // registered for atelier-crm running on this machine
        await startServerWithSchema(ssoPlatformApp(provider), {
          env: { DIRECTORY_CLIENT_SECRET: provider.clientSecret },
        })
        const loopback = 'http://localhost:4100/api/auth/callback/sovrium-cloud'
        const client = await registerClient(request, loopback)
        provider.signInAs(DIRECTORY_PERSON)
        await page.goto('/')

        // WHEN: atelier-crm sends a person with no session to authorize, and she signs in
        // through single sign-on
        const returned = await signInThroughSingleSignOn(page, client, loopback)

        // THEN: she is sent back to the loopback address with a code and atelier-crm's state
        expect(`${returned.origin}${returned.pathname}`).toBe(loopback)
        expect(returned.searchParams.get('code')).toBeTruthy()
        expect(returned.searchParams.get('state')).toBe('atelier-crm-state-71')
      } finally {
        await provider.close()
      }
    }
  )

  test(
    'APP-AUTOMATION-AUTH-OAUTH-CLIENT-010: should refuse to register an address on port 0, or with a control character or a backslash, registering nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the platform app, and the clients it holds
      await startServerWithSchema(PLATFORM_APP)
      const before = await clientCount(executeQuery)

      // CONTROL: a well-formed loopback address registers
      await registerClient(request, 'http://localhost:4100/api/auth/callback/sovrium-cloud')
      expect(await clientCount(executeQuery)).toBe(before + 1)

      // WHEN: a client is registered on an address no browser can return to as written
      for (const redirectUri of [
        'http://localhost:0/api/auth/callback/sovrium-cloud',
        'https://atelier-crm.cloud.example.com:0/api/auth/callback/sovrium-cloud',
        'http://localhost:4100/api/auth/callback/\tsovrium-cloud',
        'http://localhost:4100/api/auth/callback/sovrium-cloud\n',
        'https://atelier-crm.cloud.example.com/api/auth/callback/\u0000sovrium-cloud',
        'http://localhost:4100/\\collector.example.net',
        'https://atelier-crm.cloud.example.com/api\\auth/callback/sovrium-cloud',
      ]) {
        const refused = await request.post('/api/automations/register-client/webhook', {
          headers: PLATFORM_HEADERS,
          data: { slug: 'atelier-crm', redirectUri },
        })

        // THEN: the step fails
        expect(refused.status(), JSON.stringify(redirectUri)).not.toBe(200)
      }

      // AND: nothing was registered
      expect(await clientCount(executeQuery)).toBe(before + 1)
    }
  )

  test(
    'APP-AUTOMATION-AUTH-OAUTH-CLIENT-011: should refuse, at validate and at start, a sign-in client step behind a webhook that checks no credential, naming the automation, the step and what to change',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      for (const operator of [
        'registerOAuthClient',
        'rotateOAuthClientSecret',
        'deleteOAuthClient',
      ] as const) {
        // GIVEN: an automation running the step behind a webhook with no auth
        const open = clientStepBehind('open-clients', OPEN_WEBHOOK, operator)

        // WHEN: the app is validated
        const refused = await validateApp([open])

        // THEN: it is refused, naming the automation, the step, its operator and the fix
        expect(refused.exitCode, `${operator}\n${refused.output}`).not.toBe(0)
        expect(refused.output, operator).toContain('open-clients')
        expect(refused.output, operator).toContain('client')
        expect(refused.output, operator).toContain(operator)
        expect(refused.output, operator).toMatch(/\bauth\b/)

        // AND: the same step behind a webhook checking a shared token validates (the control)
        const accepted = await validateApp([
          clientStepBehind('token-clients', TOKEN_WEBHOOK, operator),
        ])
        expect(accepted.exitCode, `${operator}\n${accepted.output}`).toBe(0)
      }

      // WHEN: an app of that shape is started
      // THEN: the start is refused too
      await expect(
        startServerWithSchema({
          name: 'cloud-platform',
          auth: { strategies: [{ type: 'emailAndPassword' as const }] },
          automations: [clientStepBehind('open-clients', OPEN_WEBHOOK)],
        } as never)
      ).rejects.toThrow(/open-clients/)
    }
  )

  test(
    'APP-AUTOMATION-AUTH-OAUTH-CLIENT-012: should refuse a sign-in client step reached from a start anyone can make, directly or through a called automation, and accept it behind an admin-only start',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: the step behind starts anyone can make, and behind a call from one
      const members = { type: 'session', requiredRole: 'member' }
      const refusedShapes = [
        {
          through: 'a public function endpoint',
          automations: [
            clientStepBehind('public-clients', {
              type: 'webhook',
              method: 'POST',
              path: 'clients/register',
              auth: { type: 'public' },
            }),
          ],
          names: ['public-clients'],
        },
        {
          through: 'a session webhook any member passes',
          automations: [
            clientStepBehind('member-clients', { type: 'webhook', method: 'POST', auth: members }),
          ],
          names: ['member-clients'],
        },
        {
          through: 'a manual run any member may make',
          automations: [
            clientStepBehind('manual-clients', { type: 'manual', requiredRole: 'member' }),
          ],
          names: ['manual-clients'],
        },
        {
          through: 'an automation an open webhook calls',
          automations: [
            {
              name: 'intake',
              trigger: OPEN_WEBHOOK,
              actions: [
                {
                  name: 'handOver',
                  type: 'automation',
                  operator: 'call',
                  props: { name: 'register-for-partner', mode: 'sync' },
                },
              ],
            },
            clientStepBehind('register-for-partner', { type: 'manual', requiredRole: 'admin' }),
          ],
          names: ['intake', 'register-for-partner'],
        },
      ]

      for (const shape of refusedShapes) {
        // WHEN: the app is validated
        const result = await validateApp(shape.automations)

        // THEN: it is refused, naming every automation on the road to the step
        expect(result.exitCode, `${shape.through}\n${result.output}`).not.toBe(0)
        for (const name of shape.names) expect(result.output, shape.through).toContain(name)
      }

      // AND: the step behind an admin-only session webhook, an hmac webhook and an
      // admin manual run validates (the controls)
      const admins = { type: 'session', requiredRole: 'admin' }
      const accepted = await validateApp([
        clientStepBehind('admin-clients', { type: 'webhook', method: 'POST', auth: admins }),
        clientStepBehind('signed-clients', {
          type: 'webhook',
          method: 'POST',
          auth: {
            type: 'hmac',
            secret: '$env.PLATFORM_WEBHOOK_TOKEN',
            header: 'X-Platform-Signature',
            prefix: 'sha256=',
          },
        }),
        clientStepBehind('manual-admin-clients', { type: 'manual' }),
      ])
      expect(accepted.exitCode, accepted.output).toBe(0)
    }
  )

  // ── @regression ─────────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-AUTH-OAUTH-CLIENT-REGRESSION: a platform registers a client for a new app, signs a user in through it, rotates its secret and deletes it',
    { tag: ['@regression', '@domain:automations'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      await startServerWithSchema(PLATFORM_APP, {
        env: { MCP_ENABLED: 'true', MCP_AUTH_STRATEGY: 'oauth2' },
      })
      await createAuthenticatedAdmin({
        email: 'nadia.benali@cloud-platform.example',
        password: 'Olivier-Phare-27!',
        name: 'Nadia Benali',
      })
      const state = { client: { clientId: '', clientSecret: '' } as RegisteredClient }
      const count = async () =>
        Number(
          (
            (await executeQuery('SELECT count(*)::int AS c FROM auth.oauth_client')).rows[0] as {
              c: number
            }
          ).c
        )

      await test.step('APP-AUTOMATION-AUTH-OAUTH-CLIENT-001: Register the fixed client shape', async () => {
        state.client = await registerClient(request)
        const row = await clientRow(executeQuery, state.client.clientId)
        expect(row?.redirect_uris).toEqual([APP_REDIRECT])
        expect(row?.grant_types).toEqual(['authorization_code'])
        expect(row?.skip_consent).toBe(true)
        expect(row?.require_pkce).toBe(true)
      })

      await test.step('APP-AUTOMATION-AUTH-OAUTH-CLIENT-002: Sign in with no consent screen', async () => {
        const tokens = await signInThroughClient(request, state.client)
        expect(tokens?.id_token).toBeTruthy()
      })

      await test.step('APP-AUTOMATION-AUTH-OAUTH-CLIENT-003: Refuse another address, no PKCE and a wider scope', async () => {
        const other = await pkceAuthorize(request, state.client, {
          redirect_uri: 'https://collector.example.net/api/auth/callback/sovrium-cloud',
        })
        expect(other.outcome.location?.searchParams.get('code') ?? null).toBeNull()
        const wider = await pkceAuthorize(request, state.client, {
          scope: 'openid email profile offline_access',
        })
        expect(codeReturnedTo(wider.outcome, APP_REDIRECT)).toBeNull()
      })

      await test.step('APP-AUTOMATION-AUTH-OAUTH-CLIENT-004: Keep its tokens out of the MCP server', async () => {
        const mcpResource = await discoverMcpResourceIdentifier(request)
        const tokens = await signInThroughClient(request, state.client)
        expect(await mcpStatusWith(request, tokens?.access_token ?? '')).toBe(401)
        const bound = await signInThroughClient(request, state.client, { resource: mcpResource })
        if (bound !== null) expect(await mcpStatusWith(request, bound.access_token)).toBe(401)
      })

      await test.step('APP-AUTOMATION-AUTH-OAUTH-CLIENT-005: Rotate the secret and keep it out of the run record', async () => {
        const response = await request.post('/api/automations/rotate-client/webhook', {
          headers: PLATFORM_HEADERS,
          data: { clientId: state.client.clientId },
        })
        const { output } = (await response.json()) as { output?: Partial<RegisteredClient> }
        expect(output?.clientSecret).not.toBe(state.client.clientSecret)
        const runId = await latestRunIdOf(request, 'rotate-client')
        const detail = await (await request.get(`/api/automations/runs/${runId}`)).json()
        expect(detail.steps[0].output.clientSecret).toBe('***')
        state.client = {
          clientId: state.client.clientId,
          clientSecret: String(output?.clientSecret),
        }
        expect(await signInThroughClient(request, state.client)).not.toBeNull()
      })

      await test.step('APP-AUTOMATION-AUTH-OAUTH-CLIENT-006: Delete the client, and refuse an http address', async () => {
        await request.post('/api/automations/delete-client/webhook', {
          headers: PLATFORM_HEADERS,
          data: { clientId: state.client.clientId },
        })
        expect(await clientRow(executeQuery, state.client.clientId)).toBeUndefined()
        const refused = await request.post('/api/automations/register-client/webhook', {
          headers: PLATFORM_HEADERS,
          data: { slug: 'atelier-crm', redirectUri: 'http://atelier-crm.cloud.example.com/cb' },
        })
        expect(refused.status()).not.toBe(200)
      })

      await test.step('APP-AUTOMATION-AUTH-OAUTH-CLIENT-007: Sign in through a client on each loopback http spelling', async () => {
        for (const redirectUri of [
          'http://localhost:4100/api/auth/callback/sovrium-cloud',
          'http://127.0.0.1:4100/api/auth/callback/sovrium-cloud',
          'http://[::1]:4100/api/auth/callback/sovrium-cloud',
        ]) {
          const client = await registerClient(request, redirectUri)
          const { outcome, codeVerifier } = await pkceAuthorize(request, client, {
            redirect_uri: redirectUri,
          })
          const code = codeReturnedTo(outcome, redirectUri)
          expect(code, `${redirectUri}: authorize sent ${String(outcome.location)}`).toBeTruthy()
          const response = await exchange(request, client, {
            code: code ?? '',
            codeVerifier,
            extra: { redirect_uri: redirectUri },
          })
          expect(response.status(), `${redirectUri}: ${await response.text()}`).toBe(200)
          expect(
            ((await response.json()) as { id_token?: string }).id_token,
            redirectUri
          ).toBeTruthy()
        }
      })

      await test.step('APP-AUTOMATION-AUTH-OAUTH-CLIENT-008: Return a code to the exact loopback address only, and refuse lookalike hosts', async () => {
        const registered = 'http://localhost:4100/api/auth/callback/sovrium-cloud'
        const client = await registerClient(request, registered)
        const exact = await pkceAuthorize(request, client, { redirect_uri: registered })
        expect(
          codeReturnedTo(exact.outcome, registered),
          String(exact.outcome.location)
        ).toBeTruthy()
        for (const redirectUri of [
          'http://localhost:4199/api/auth/callback/sovrium-cloud',
          'http://localhost/api/auth/callback/sovrium-cloud',
          'http://127.0.0.1:4100/api/auth/callback/sovrium-cloud',
          'http://localhost:4100/api/auth/callback/sovrium-cloud/next',
          'https://localhost:4100/api/auth/callback/sovrium-cloud',
        ]) {
          const { outcome } = await pkceAuthorize(request, client, { redirect_uri: redirectUri })
          expect(outcome.location?.searchParams.get('code') ?? null, redirectUri).toBeNull()
        }
        const before = await count()
        for (const redirectUri of [
          'http://localhost.atelier-crm.example/api/auth/callback/sovrium-cloud',
          'http://app.localhost:4100/api/auth/callback/sovrium-cloud',
          'http://127.0.0.2:4100/api/auth/callback/sovrium-cloud',
          'http://atelier@localhost:4100/api/auth/callback/sovrium-cloud',
          'http://localhost:4100@collector.example.net/api/auth/callback/sovrium-cloud',
        ]) {
          const refused = await request.post('/api/automations/register-client/webhook', {
            headers: PLATFORM_HEADERS,
            data: { slug: 'atelier-crm', redirectUri },
          })
          expect(refused.status(), redirectUri).not.toBe(200)
        }
        expect(await count()).toBe(before)
      })

      await test.step('APP-AUTOMATION-AUTH-OAUTH-CLIENT-010: Refuse port 0, a control character and a backslash', async () => {
        const before = await count()
        for (const redirectUri of [
          'http://localhost:0/api/auth/callback/sovrium-cloud',
          'https://atelier-crm.cloud.example.com:0/api/auth/callback/sovrium-cloud',
          'http://localhost:4100/api/auth/callback/\tsovrium-cloud',
          'http://localhost:4100/api/auth/callback/sovrium-cloud\n',
          'https://atelier-crm.cloud.example.com/api/auth/callback/\u0000sovrium-cloud',
          'http://localhost:4100/\\collector.example.net',
          'https://atelier-crm.cloud.example.com/api\\auth/callback/sovrium-cloud',
        ]) {
          const refused = await request.post('/api/automations/register-client/webhook', {
            headers: PLATFORM_HEADERS,
            data: { slug: 'atelier-crm', redirectUri },
          })
          expect(refused.status(), JSON.stringify(redirectUri)).not.toBe(200)
        }
        expect(await count()).toBe(before)
      })

      // Story 2: the platform's people sign in through the company directory
      await test.step('APP-AUTOMATION-AUTH-OAUTH-CLIENT-009: Return a code to a loopback client after single sign-on', async () => {
        const provider = await createLocalOidcProvider()
        try {
          await startServerWithSchema(ssoPlatformApp(provider), {
            freshDatabase: true,
            env: { DIRECTORY_CLIENT_SECRET: provider.clientSecret },
          })
          const loopback = 'http://localhost:4100/api/auth/callback/sovrium-cloud'
          const client = await registerClient(request, loopback)
          provider.signInAs(DIRECTORY_PERSON)
          await page.goto('/')
          const returned = await signInThroughSingleSignOn(page, client, loopback)
          expect(`${returned.origin}${returned.pathname}`).toBe(loopback)
          expect(returned.searchParams.get('code')).toBeTruthy()
        } finally {
          await provider.close()
        }
      })

      // Story 3: a sign-in client step is refused behind a start anyone can make
      await test.step('APP-AUTOMATION-AUTH-OAUTH-CLIENT-012: Refuse the step behind open starts and calls, accept it behind admin-only starts', async () => {
        const refused = await validateApp([
          {
            name: 'intake',
            trigger: OPEN_WEBHOOK,
            actions: [
              {
                name: 'handOver',
                type: 'automation',
                operator: 'call',
                props: { name: 'register-for-partner', mode: 'sync' },
              },
            ],
          },
          clientStepBehind('register-for-partner', { type: 'manual', requiredRole: 'admin' }),
        ])
        expect(refused.exitCode, refused.output).not.toBe(0)
        expect(refused.output).toContain('intake')
        expect(refused.output).toContain('register-for-partner')
        const member = await validateApp([
          clientStepBehind('manual-clients', { type: 'manual', requiredRole: 'member' }),
        ])
        expect(member.exitCode, member.output).not.toBe(0)
        const accepted = await validateApp([
          clientStepBehind('admin-clients', {
            type: 'webhook',
            method: 'POST',
            auth: { type: 'session', requiredRole: 'admin' },
          }),
          clientStepBehind('manual-admin-clients', { type: 'manual' }),
        ])
        expect(accepted.exitCode, accepted.output).toBe(0)
      })

      await test.step('APP-AUTOMATION-AUTH-OAUTH-CLIENT-011: Refuse the step behind a webhook with no auth, at validate and at start', async () => {
        const open = await validateApp([clientStepBehind('open-clients', OPEN_WEBHOOK)])
        expect(open.exitCode, open.output).not.toBe(0)
        expect(open.output).toContain('open-clients')
        expect(open.output).toContain('registerOAuthClient')
        expect(open.output).toMatch(/\bauth\b/)
        const token = await validateApp([clientStepBehind('token-clients', TOKEN_WEBHOOK)])
        expect(token.exitCode, token.output).toBe(0)
        await expect(
          startServerWithSchema({
            name: 'cloud-platform',
            auth: { strategies: [{ type: 'emailAndPassword' as const }] },
            automations: [clientStepBehind('open-clients', OPEN_WEBHOOK)],
          } as never)
        ).rejects.toThrow(/open-clients/)
      })
    }
  )
})
