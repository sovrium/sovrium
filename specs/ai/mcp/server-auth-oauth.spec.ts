/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { request as httpRequest } from 'node:http'
import { SignJWT, base64url, exportJWK, generateKeyPair, type JWK } from 'jose'
import { generateSync } from 'otplib'
import { test, expect } from '@/specs/fixtures'
import { extractTokenFromUrl, extractUrlFromEmail } from '@/specs/fixtures/email'
import {
  MCP_AUTH,
  asApiKey,
  buildMcpRequestBody,
  buildMcpRequestHeaders,
  discoverMcpResourceIdentifier,
} from '@/specs/fixtures/mcp'
import { OAuthTestHelper, generatePkcePair } from '@/specs/fixtures/oauth'
import { TEST_INTERNAL_SCHEDULER_TOKEN } from '@/specs/fixtures/test-constants'
import { UNREACHABLE_PUBLIC_HOST, postBehindProxy } from '@/specs/helpers/behind-proxy'
import type { MailpitEmail } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, APIResponse, PlaywrightWorkerArgs } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for OAuth 2.1 Authentication of MCP clients
 *
 * Source: docs/user-stories/as-developer/ai/mcp/server-auth-oauth.md
 *
 * Validates the OAuth-server-mode path for MCP: when `app.auth` is configured,
 * `MCP_AUTH_STRATEGY` defaults to `oauth2`, and `/mcp` requests must carry a
 * Bearer access token issued by the platform's own Better Auth `oauth-provider`
 * plugin (see `US-AUTH-OAUTH-SERVER`).
 *
 * Endpoints exercised:
 *
 * - `/mcp` — JSON-RPC mount; returns 401 + WWW-Authenticate (RFC 9728) when
 *   bearer is missing/invalid; accepts when bearer is a valid plugin-issued token.
 * - `/.well-known/oauth-authorization-server` — RFC 8414 (plugin)
 * - `/.well-known/oauth-protected-resource`   — RFC 9728 (Sovrium custom handler)
 * - `/api/auth/oauth2/{register,authorize,token}` — plugin endpoints used by
 *   MCP clients to bootstrap a session.
 *
 * The full OAuth dance is exercised by the `oauthClient` fixture; this spec
 * focuses on the MCP-side surface (401 contract, role inheritance, env-var
 * cross-rule).
 */

/**
 * A random opaque string of access-token shape. Used only to build a bearer the
 * authorization server has never issued, so its rejection is attributable to the
 * token being unknown rather than to its shape.
 */
const randomOpaqueToken = (): string => {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Run the OAuth 2.1 dance (register, authorize with PKCE, exchange) for the user
 * signed in on `request`, and return an access token for this MCP server.
 */
const acquireMcpAccessToken = async (
  oauthClient: OAuthTestHelper,
  request: APIRequestContext,
  dpopKey?: DpopKey
): Promise<string> => {
  const redirectUri = 'http://localhost:33418/cb-standing'
  const { client_id } = await oauthClient.registerClient({
    clientName: 'mcp-standing-client',
    redirectUris: [redirectUri],
    applicationType: 'native',
    tokenEndpointAuthMethod: 'none',
  })
  const pkce = await generatePkcePair()
  const mcpResource = await discoverMcpResourceIdentifier(request)
  const { code } = await oauthClient.getAuthorizationCodeWithPkce({
    clientId: client_id,
    redirectUri,
    scope: 'openid',
    codeChallenge: pkce.codeChallenge,
    codeChallengeMethod: 'S256',
    resource: mcpResource,
  })
  const exchange = {
    clientId: client_id,
    code,
    redirectUri,
    codeVerifier: pkce.codeVerifier,
    resource: mcpResource,
  }
  return dpopKey === undefined
    ? (await oauthClient.exchangeCode(exchange)).access_token
    : exchangeCodeForDpopBoundToken(request, exchange, dpopKey)
}

/**
 * A client's DPoP key pair (RFC 9449). A token minted with a proof signed by
 * this key is bound to it: every later call must carry a fresh proof signed by
 * the same key, naming the method and the address the call is sent to.
 */
interface DpopKey {
  readonly privateKey: CryptoKey
  readonly publicJwk: JWK
}

const newDpopKey = async (): Promise<DpopKey> => {
  const { privateKey, publicKey } = await generateKeyPair('ES256', { extractable: true })
  return { privateKey, publicJwk: await exportJWK(publicKey) }
}

/**
 * A DPoP proof for one request: `POST` to `url`, signed by `key`. With an
 * access token, the proof also carries its hash (`ath`), as a call to a
 * protected resource requires.
 */
const dpopProof = async (key: DpopKey, url: string, accessToken?: string): Promise<string> => {
  const ath =
    accessToken === undefined
      ? {}
      : {
          ath: base64url.encode(
            new Uint8Array(
              await crypto.subtle.digest('SHA-256', new TextEncoder().encode(accessToken))
            )
          ),
        }
  return new SignJWT({ htm: 'POST', htu: url, jti: crypto.randomUUID(), ...ath })
    .setProtectedHeader({ alg: 'ES256', typ: 'dpop+jwt', jwk: key.publicJwk })
    .setIssuedAt()
    .sign(key.privateKey)
}

/**
 * Exchange an authorization code at the token endpoint with a DPoP proof, so
 * the access token comes back bound to `key`. The proof names the token
 * endpoint the server advertises, as a client reads it from the metadata.
 */
const exchangeCodeForDpopBoundToken = async (
  request: APIRequestContext,
  input: {
    readonly clientId: string
    readonly code: string
    readonly redirectUri: string
    readonly codeVerifier: string
    readonly resource: string
  },
  key: DpopKey
): Promise<string> => {
  const metadata = (await (
    await request.get('/.well-known/oauth-authorization-server')
  ).json()) as { readonly token_endpoint: string }
  const response = await request.post('/api/auth/oauth2/token', {
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      DPoP: await dpopProof(key, metadata.token_endpoint),
    },
    data: new URLSearchParams({
      grant_type: 'authorization_code',
      code: input.code,
      redirect_uri: input.redirectUri,
      client_id: input.clientId,
      code_verifier: input.codeVerifier,
      resource: input.resource,
    }).toString(),
  })
  const body = await response.text()
  expect(response.status(), body).toBe(200)
  const tokens = JSON.parse(body) as { readonly access_token: string; readonly token_type: string }
  expect(tokens.token_type).toBe('DPoP')
  return tokens.access_token
}

/**
 * The public address of an app deployed behind a TLS-terminating proxy.
 * An https `BASE_URL` on a host that is not loopback is the production posture:
 * it turns on Secure cookies and the sign-in library's Origin check.
 */
const PUBLIC_BASE_URL = 'https://crm.example.com'

/**
 * Sign a user up and run the OAuth dance on a server started with
 * `BASE_URL: PUBLIC_BASE_URL`, and return a genuine access token for its MCP
 * resource.
 *
 * Under that posture the sign-in library refuses a cookie-carrying POST that
 * names no `Origin` (the fixture's `signIn`, its admin registrar and the
 * consent POST all hit that). A browser always sends `Origin`, so this request
 * context does too: every call carries `Origin: PUBLIC_BASE_URL`, from the
 * sign-up that creates the session onwards. Registering a client is reserved
 * to administrators, so `makeAdmin` grants the role in the database, as the
 * admin fixture does for a first admin.
 */
const mintTokenBehindHttpsBaseUrl = async (
  playwright: PlaywrightWorkerArgs['playwright'],
  serverUrl: string,
  makeAdmin: (userId: string) => Promise<unknown>,
  options: { readonly email?: string; readonly dpopKey?: DpopKey } = {}
): Promise<string> => {
  const browserLike = await playwright.request.newContext({
    baseURL: serverUrl,
    extraHTTPHeaders: { origin: PUBLIC_BASE_URL },
  })
  try {
    const signUp = await browserLike.post('/api/auth/sign-up/email', {
      data: {
        email: options.email ?? 'claire@crm.example.com',
        password: 'SuperSecret123!',
        name: 'Claire Martin',
      },
    })
    expect(signUp.status()).toBe(200)
    const { user } = (await signUp.json()) as { readonly user: { readonly id: string } }
    await makeAdmin(user.id)

    const oauth = new OAuthTestHelper(browserLike)
    const redirectUri = 'http://localhost:33418/cb-behind-proxy'
    const { client_id } = await oauth.registerClient(
      {
        clientName: 'Claude Desktop',
        redirectUris: [redirectUri],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      },
      { as: 'caller' }
    )
    const pkce = await generatePkcePair()
    const mcpResource = await discoverMcpResourceIdentifier(browserLike)
    const { code } = await oauth.getAuthorizationCodeWithPkce({
      clientId: client_id,
      redirectUri,
      scope: 'openid',
      codeChallenge: pkce.codeChallenge,
      codeChallengeMethod: 'S256',
      resource: mcpResource,
    })
    const exchange = {
      clientId: client_id,
      code,
      redirectUri,
      codeVerifier: pkce.codeVerifier,
      resource: mcpResource,
    }
    return options.dpopKey === undefined
      ? (await oauth.exchangeCode(exchange)).access_token
      : await exchangeCodeForDpopBoundToken(browserLike, exchange, options.dpopKey)
  } finally {
    await browserLike.dispose()
  }
}

/**
 * Call `tools/list` on `/mcp` the way the proxy forwards it: to the real
 * listener, with `Host` naming `publicHost`, and with `token` as the bearer
 * (or no `Authorization` header at all when `token` is undefined).
 */
const listToolsBehindProxy = (serverUrl: string, publicHost: string, token?: string) =>
  postBehindProxy(serverUrl, '/mcp', {
    publicHost,
    json: buildMcpRequestBody(1, 'tools/list', {}),
    headers: {
      ...buildMcpRequestHeaders('tools/list', {}, token),
      accept: 'application/json, text/event-stream',
    },
  })

/**
 * GET `path` on the listener with `Host` naming `host`, as a request addressed
 * to another name of the same app arrives (a `www` alias, the hosting
 * platform's own name). Playwright's request context cannot send an arbitrary
 * `Host`, so this is a raw request to the listener.
 */
const getAddressedTo = (
  serverUrl: string,
  path: string,
  host: string
): Promise<{ readonly status: number; readonly body: string }> => {
  const target = new URL(path, serverUrl)
  return new Promise((resolve, reject) => {
    const outgoing = httpRequest(
      {
        hostname: target.hostname,
        port: target.port,
        path: `${target.pathname}${target.search}`,
        method: 'GET',
        headers: {
          host,
          'x-forwarded-host': host,
          'x-forwarded-proto': 'https',
          accept: 'application/json',
        },
      },
      (incoming) => {
        const chunks: Buffer[] = []
        incoming.on('data', (chunk: Buffer) => chunks.push(chunk))
        incoming.on('end', () =>
          resolve({
            status: incoming.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
          })
        )
        incoming.on('error', reject)
      }
    )
    outgoing.on('error', reject)
    outgoing.end()
  })
}

/** The tool names of a `tools/list` answer, or a readable failure. */
const toolNamesOf = (body: string): readonly string[] => {
  const parsed = JSON.parse(body) as {
    readonly result?: { readonly tools?: { readonly name: string }[] }
  }
  return (parsed.result?.tools ?? []).map((tool) => tool.name)
}

/**
 * POST one 2025-era JSON-RPC message as an older client does (no `_meta`
 * envelope, `MCP-Protocol-Version` after `initialize`) and read the answer,
 * whether it comes back as JSON or as the last event of a stream.
 */
const postLegacy = async (
  request: APIRequestContext,
  credential: Readonly<Record<string, string>>,
  message: Readonly<Record<string, unknown>>,
  protocolVersion?: string
): Promise<{
  readonly result?: {
    readonly protocolVersion?: string
    readonly tools?: ReadonlyArray<{ readonly name: string }>
  }
  readonly error?: { readonly code?: number }
}> => {
  const response = await request.post('/mcp', {
    headers: {
      ...credential,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...(protocolVersion === undefined ? {} : { 'MCP-Protocol-Version': protocolVersion }),
    },
    data: message,
  })
  const text = await response.text()
  const streamed = (response.headers()['content-type'] ?? '').includes('text/event-stream')
  const payload = streamed
    ? text
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim())
        .at(-1)
    : text
  return payload === undefined || payload === '' ? {} : JSON.parse(payload)
}

/**
 * A payroll table only administrators may read. Its list tool,
 * `crm_payroll_list`, is offered to a token only when the token is read as an
 * administrator's: the probe a spec uses to tell an administrator's token from
 * a member's or a stranger's. The operator console's own tools are not offered
 * over OAuth by default (DEC-1734), so they cannot serve as that probe.
 */
const PAYROLL_TABLE = {
  name: 'payroll',
  fields: [{ name: 'monthly_salary', type: 'decimal' as const }],
  permissions: { read: ['admin'] },
}

/** The tool only an administrator's token is offered ({@link PAYROLL_TABLE}). */
const ADMIN_PROBE_TOOL = 'crm_payroll_list'

/** The bare CRM the proxy specs boot, with its administrator-only table. */
const CRM_WITH_PAYROLL = { name: 'crm', auth: MCP_AUTH, tables: [PAYROLL_TABLE] }

/**
 * A contacts book: the app every connection-lifetime spec
 * (-021 to -027) connects a client to. `crm_contacts_list` is the call a
 * connector makes; `crm_payroll_list` is offered to an administrator only.
 */
const CONTACTS_BOOK = {
  name: 'crm',
  auth: MCP_AUTH,
  tables: [
    {
      name: 'contacts',
      fields: [{ name: 'email', type: 'email' as const }],
      // A member only lists through the AI tools, so her connection is read only.
      permissions: {
        read: ['admin', 'member'],
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
      },
    },
    PAYROLL_TABLE,
  ],
}

/**
 * What an MCP client keeps once a person has connected it: its client id, the
 * resource it asked for, and the two tokens. The refresh token is the
 * connection itself (`offline_access`); the access token is what each call
 * carries.
 */
interface Connector {
  readonly clientId: string
  readonly resource: string
  readonly accessToken: string
  readonly refreshToken: string
}

/**
 * Connect a client the way Claude does, for the person signed in on `request`:
 * register, authorize with PKCE asking `offline_access`, consent, exchange.
 */
const connectClient = async (
  oauthClient: OAuthTestHelper,
  request: APIRequestContext
): Promise<Connector> => {
  const redirectUri = 'http://localhost:33418/cb-connector'
  const { client_id } = await oauthClient.registerClient({
    clientName: 'Claude',
    redirectUris: [redirectUri],
    applicationType: 'native',
    tokenEndpointAuthMethod: 'none',
    grantTypes: ['authorization_code', 'refresh_token'],
  })
  const pkce = await generatePkcePair()
  const resource = await discoverMcpResourceIdentifier(request)
  const { code } = await oauthClient.getAuthorizationCodeWithPkce({
    clientId: client_id,
    redirectUri,
    scope: 'openid offline_access',
    codeChallenge: pkce.codeChallenge,
    codeChallengeMethod: 'S256',
    resource,
  })
  const tokens = await oauthClient.exchangeCode({
    clientId: client_id,
    code,
    redirectUri,
    codeVerifier: pkce.codeVerifier,
    resource,
  })
  expect(tokens.refresh_token, 'offline_access grants the connector a refresh token').toBeTruthy()
  return {
    clientId: client_id,
    resource,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token!,
  }
}

/**
 * Trade the connector's refresh token for a new access token, as a public
 * client does, from `connector`: a context that carries no cookie, like the
 * client itself, so no session of the person's can stand in for the grant.
 */
const refreshConnector = (connector: APIRequestContext, client: Connector) =>
  connector.post('/api/auth/oauth2/token', {
    form: {
      grant_type: 'refresh_token',
      refresh_token: client.refreshToken,
      client_id: client.clientId,
      resource: client.resource,
    },
  })

/** The `error` an OAuth error answer names, or undefined. */
const oauthErrorOf = async (response: APIResponse): Promise<string | undefined> => {
  const body = (await response.json().catch(() => ({}))) as { readonly error?: unknown }
  return typeof body.error === 'string' ? body.error : undefined
}

/** Call the connector's tool on `/mcp` with `token`, from the cookie-less `connector`. */
const callContactsList = (connector: APIRequestContext, token: string, id: number) => {
  const params = { name: 'crm_contacts_list', arguments: {} }
  return connector.post('/mcp', {
    headers: buildMcpRequestHeaders('tools/call', params, token),
    data: buildMcpRequestBody(id, 'tools/call', params),
  })
}

/** A request context that carries no cookie: the MCP client, not the person's browser. */
const openConnector = (playwright: PlaywrightWorkerArgs['playwright'], serverUrl: string) =>
  playwright.request.newContext({ baseURL: serverUrl })

/** The JSON-RPC answer of an `/mcp` call, whether it came back as JSON or as the last event of a stream. */
const rpcAnswerOf = async (
  response: APIResponse
): Promise<{
  readonly result?: { readonly isError?: boolean; readonly tools?: { readonly name: string }[] }
  readonly error?: { readonly code?: number }
}> => {
  const text = await response.text()
  const streamed = (response.headers()['content-type'] ?? '').includes('text/event-stream')
  const payload = streamed
    ? text
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim())
        .at(-1)
    : text
  return payload === undefined || payload === '' ? {} : JSON.parse(payload)
}

/** Assert the connector's tool call was served: 200, a result, and no tool error. */
const expectToolCallServed = async (response: APIResponse): Promise<void> => {
  expect(response.status(), 'the tool call is answered').toBe(200)
  const answer = await rpcAnswerOf(response)
  expect(answer.error, 'no JSON-RPC error').toBeUndefined()
  expect(answer.result?.isError, 'the tool ran').not.toBe(true)
}

/** The names of the tools `token` lists, from the cookie-less `connector`. */
const toolsListedFor = async (
  connector: APIRequestContext,
  token: string,
  id: number
): Promise<{ readonly status: number; readonly names: readonly string[] }> => {
  const response = await connector.post('/mcp', {
    headers: buildMcpRequestHeaders('tools/list', {}, token),
    data: buildMcpRequestBody(id, 'tools/list', {}),
  })
  if (response.status() !== 200) return { status: response.status(), names: [] }
  const answer = await rpcAnswerOf(response)
  return { status: 200, names: (answer.result?.tools ?? []).map((tool) => tool.name) }
}

/** One entry of the administrator's audit trail, as `GET /api/admin/audit-log` answers it. */
interface AuditEntry {
  readonly action: string
  readonly actor: {
    readonly id: string | null
    readonly type: string
    readonly email?: string
  }
  readonly resource: { readonly type: string; readonly id: string }
  readonly severity: string
  readonly result: string
  readonly metadata?: Readonly<Record<string, unknown>>
}

/**
 * Every entry of the trail about an AI client's connection, read by the
 * administrator signed in on `request` (the `-036` to `-045` audit specs).
 */
const aiClientEntriesSeenBy = async (request: APIRequestContext): Promise<AuditEntry[]> => {
  const response = await request.get('/api/admin/audit-log?resourceType=ai_client')
  expect(response.status(), await response.text()).toBe(200)
  return ((await response.json()) as { readonly items: AuditEntry[] }).items
}

/**
 * The grant id the console lists for `accountId`'s connection, read by the
 * administrator signed in on `request`: the id every AI-client entry about that
 * connection names as its resource.
 */
const consoleGrantIdOf = async (request: APIRequestContext, accountId: string): Promise<string> => {
  const response = await request.get('/api/admin/mcp/clients')
  expect(response.status(), await response.text()).toBe(200)
  const { clients } = (await response.json()) as {
    readonly clients: ReadonlyArray<{
      readonly id: string
      readonly account: { readonly id: string }
    }>
  }
  const grant = clients.find((row) => row.account.id === accountId)
  expect(grant, 'the console lists the connection').toBeDefined()
  return grant!.id
}

/** The part of the `mailpit` fixture the invitation criteria read (-046, -047). */
type Mailbox = {
  readonly email: (localPart: string) => string
  readonly waitForEmail: (predicate: (email: MailpitEmail) => boolean) => Promise<MailpitEmail>
}

/**
 * The contacts book with a mailed sign-in link beside the password, so an
 * invited account whose address is confirmed can get in before it accepts its
 * invitation (-046, -047). The link opens no new account.
 */
const CONTACTS_BOOK_WITH_MAILED_LINK = {
  ...CONTACTS_BOOK,
  auth: {
    ...MCP_AUTH,
    strategies: [
      { type: 'emailAndPassword' as const },
      { type: 'magicLink' as const, allowSignUp: false },
    ],
  },
}

/**
 * Invite `email` as a member, as the administrator signed in on `request`
 * does, then let the account in another way before it accepts: its address is
 * confirmed and a mailed sign-in link is followed on `request`, which ends up
 * signed in as the invitee. Answers her account id and the token her
 * invitation mail carries.
 */
const inviteAndSlipIn = async (
  request: APIRequestContext,
  mailpit: Mailbox,
  executeQuery: ExecuteQueryFn,
  email: string
): Promise<{ readonly userId: string; readonly invitationToken: string }> => {
  const invited = await request.post('/api/auth/admin/invite-user', {
    data: { email, name: 'Noé Laurent', role: 'member' },
  })
  expect(invited.status(), await invited.text()).toBe(200)
  const invitation = await mailpit.waitForEmail((m) => m.To.some((t) => t.Address === email))
  const invitationToken = invitation.Text.match(/token=([A-Za-z0-9_-]+)/)?.[1]
  expect(invitationToken, 'the invitation mail carries its token').toBeDefined()
  const { rows } = await executeQuery(`SELECT id FROM auth."user" WHERE email = $1`, [email])
  const userId = String(rows[0]?.id)
  await executeQuery(`UPDATE auth."user" SET email_verified = true WHERE id = $1`, [userId])

  const asked = await request.post('/api/auth/sign-in/magic-link', {
    data: { email, callbackURL: '/' },
  })
  expect(asked.status()).toBe(200)
  const link = await mailpit.waitForEmail(
    (m) => m.To.some((t) => t.Address === email) && /^sign in/i.test(m.Subject)
  )
  const linkToken = `${link.HTML ?? ''}\n${link.Text ?? ''}`.match(
    /magic-link\/verify\?token=([^"&\s<]+)/
  )?.[1]
  expect(linkToken, 'the sign-in mail carries its link').toBeDefined()
  await request.get(`/api/auth/magic-link/verify?token=${linkToken}`, { maxRedirects: 0 })
  const session = (await (await request.get('/api/auth/get-session')).json()) as {
    readonly user?: { readonly email?: string }
  } | null
  expect(session?.user?.email, 'the invitee got in by her mailed link').toBe(email)
  return { userId, invitationToken: invitationToken! }
}

/** The id of the outstanding invitation to `email`, read by the administrator on `request`. */
const invitationIdFor = async (request: APIRequestContext, email: string): Promise<string> => {
  const listed = (await (await request.get('/api/admin/invitations')).json()) as {
    readonly items: ReadonlyArray<{ readonly id: string; readonly email: string }>
  }
  const row = listed.items.find((invitation) => invitation.email === email)
  expect(row, `an invitation to ${email} is outstanding`).toBeDefined()
  return row!.id
}

test.describe('US-AI-MCP-SERVER-AUTH-OAUTH: Authenticate MCP clients via the platform Better Auth OAuth-server', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-AUTH-OAUTH-001: when app.auth is configured the default auth strategy is oauth2',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: app.auth wired with email-password; MCP_AUTH_STRATEGY unset
      await startServerWithSchema(
        { name: 'crm', auth: { strategies: [{ type: 'emailAndPassword' }] } },
        { env: { MCP_ENABLED: 'true' } }
      )

      // WHEN: A client posts to /mcp with no token
      const response = await request.post('/mcp', {
        headers: buildMcpRequestHeaders('server/discover', {}),
        data: buildMcpRequestBody(1, 'server/discover', {}),
      })

      // THEN: 401 with a WWW-Authenticate header — proving oauth2 strategy is active
      // (token strategy would also 401 but with a different header shape)
      expect(response.status()).toBe(401)
      const wwwAuth = response.headers()['www-authenticate']
      expect(wwwAuth).toBeDefined()
      expect(wwwAuth?.toLowerCase()).toContain('bearer')
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-002: missing auth returns 401 with RFC 9728 WWW-Authenticate header',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: oauth2 mode with app.auth wired
      await startServerWithSchema(
        { name: 'crm', auth: { strategies: [{ type: 'emailAndPassword' }] } },
        { env: { MCP_ENABLED: 'true', MCP_AUTH_STRATEGY: 'oauth2' } }
      )

      // WHEN: Unauthenticated request
      const response = await request.post('/mcp', {
        headers: buildMcpRequestHeaders('server/discover', {}),
        data: buildMcpRequestBody(1, 'server/discover', {}),
      })

      // THEN: The challenge carries the RFC 9728 §5.1 `resource_metadata` pointer, and that
      // document names the authorization server. That is the discovery chain the RFC defines: the
      // challenge names the resource document, the resource document names the authorization
      // server.
      expect(response.status()).toBe(401)
      const wwwAuth = response.headers()['www-authenticate']
      expect(wwwAuth).toBeDefined()
      expect(wwwAuth).toContain('resource_metadata')
      expect(wwwAuth).toContain('/.well-known/oauth-protected-resource')

      const metadata = await request.get('/.well-known/oauth-protected-resource')
      expect(metadata.status()).toBe(200)
      const metadataBody = (await metadata.json()) as { authorization_servers?: string[] }
      expect(metadataBody.authorization_servers?.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-003: WWW-Authenticate points to /.well-known/oauth-protected-resource',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: oauth2 mode
      await startServerWithSchema(
        { name: 'crm', auth: { strategies: [{ type: 'emailAndPassword' }] } },
        { env: { MCP_ENABLED: 'true', MCP_AUTH_STRATEGY: 'oauth2' } }
      )

      // WHEN: Unauthenticated request to /mcp
      const response = await request.post('/mcp', {
        headers: buildMcpRequestHeaders('server/discover', {}),
        data: buildMcpRequestBody(1, 'server/discover', {}),
      })
      const wwwAuth = response.headers()['www-authenticate'] ?? ''
      expect(wwwAuth).toContain('/.well-known/oauth-protected-resource')

      // THEN: That URL returns the RFC 9728 §3 fields. The document is built by
      // the `mcp()` plugin; Sovrium's root route exists only because the plugin
      // matches the ROOT well-known path while Better Auth is mounted under
      // `/api/auth`, so the request has to be forwarded to reach it.
      const meta = await request.get('/.well-known/oauth-protected-resource')
      expect(meta.status()).toBe(200)
      const body = (await meta.json()) as {
        resource?: string
        authorization_servers?: string[]
        bearer_methods_supported?: string[]
      }
      expect(body.resource).toBeDefined()
      expect(body.authorization_servers?.length).toBeGreaterThan(0)
      expect(body.bearer_methods_supported).toContain('header')
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-004: /.well-known/oauth-authorization-server returns RFC 8414 metadata (plugin endpoint)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: oauth2 mode (oauth-provider plugin auto-mounts when app.auth is set)
      await startServerWithSchema(
        { name: 'crm', auth: { strategies: [{ type: 'emailAndPassword' }] } },
        { env: { MCP_ENABLED: 'true', MCP_AUTH_STRATEGY: 'oauth2' } }
      )

      // WHEN: An MCP client follows the WWW-Authenticate hint to discover the AS
      const response = await request.get('/.well-known/oauth-authorization-server')

      // THEN: 200 with required RFC 8414 fields and PKCE-S256 advertised
      expect(response.status()).toBe(200)
      const metadata = (await response.json()) as {
        authorization_endpoint?: string
        token_endpoint?: string
        registration_endpoint?: string
        code_challenge_methods_supported?: string[]
      }
      expect(metadata.authorization_endpoint).toBeDefined()
      expect(metadata.token_endpoint).toBeDefined()
      expect(metadata.registration_endpoint).toBeDefined()
      expect(metadata.code_challenge_methods_supported).toContain('S256')
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-005: a valid OAuth access token is accepted on /mcp',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, oauthClient, mcpClient, request }) => {
      // GIVEN: oauth2 mode and an authenticated user with a registered OAuth client
      await startServerWithSchema(
        { name: 'crm', auth: { strategies: [{ type: 'emailAndPassword' }] } },
        { env: { MCP_ENABLED: 'true', MCP_AUTH_STRATEGY: 'oauth2' } }
      )
      await createAuthenticatedUser({
        email: 'oauth-user@example.com',
        password: 'SuperSecret123!',
        name: 'OAuth User',
      })

      // The full OAuth dance: register → authorize (PKCE-S256) → exchange code
      const redirectUri = 'http://localhost:33418/callback'
      const { client_id } = await oauthClient.registerClient({
        clientName: 'mcp-test-client',
        redirectUris: [redirectUri],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })
      const pkce = await generatePkcePair()
      // RFC 8707 resource indicator. Without it the provider mints a token with
      // no `aud`, and an audience-less token is not a token for THIS resource —
      // `/mcp` refuses it. Discovered rather than hard-coded because the
      // identifier is derived from the server's base URL.
      const mcpResource = await discoverMcpResourceIdentifier(request)
      const { code } = await oauthClient.getAuthorizationCodeWithPkce({
        clientId: client_id,
        redirectUri,
        scope: 'openid',
        codeChallenge: pkce.codeChallenge,
        codeChallengeMethod: 'S256',
        resource: mcpResource,
      })
      const tokens = await oauthClient.exchangeCode({
        clientId: client_id,
        code,
        redirectUri,
        codeVerifier: pkce.codeVerifier,
        resource: mcpResource,
      })

      // WHEN: The plugin-issued access_token is used as the MCP bearer
      await mcpClient.connect('http', tokens.access_token)
      const discovered = await mcpClient.discover()

      // THEN: The MCP route accepts it and serves the advertisement. Asserting
      // the advertised revision rather than merely "no error" keeps this a
      // positive control: a 401, or any JSON-RPC error envelope, throws out of
      // `discover()` before this line is reached.
      expect(discovered.supportedVersions).toEqual(['2026-07-28'])
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-006: connecting role inherits auth.user.role',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      oauthClient,
      mcpClient,
      request,
    }) => {
      // GIVEN: A user with admin role authenticates and gets an OAuth token
      // (admin / member / viewer are built-in roles in `BUILT_IN_ROLES`; declaring
      // them under `auth.roles` triggers a "Custom role names cannot conflict"
      // schema error. The plain emailAndPassword strategy already exposes the
      // built-in admin role to `createAuthenticatedAdmin`.)
      await startServerWithSchema(
        {
          name: 'crm',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          tables: [
            {
              name: 'contacts',
              fields: [{ name: 'email', type: 'email' }],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true', MCP_AUTH_STRATEGY: 'oauth2' } }
      )
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SuperSecret123!',
        name: 'Admin User',
      })

      const redirectUri = 'http://localhost:33418/cb'
      const { client_id } = await oauthClient.registerClient({
        clientName: 'admin-mcp',
        redirectUris: [redirectUri],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })
      const pkce = await generatePkcePair()
      // RFC 8707 resource indicator. Without it the provider mints a token with
      // no `aud`, and an audience-less token is not a token for THIS resource —
      // `/mcp` refuses it. Discovered rather than hard-coded because the
      // identifier is derived from the server's base URL.
      const mcpResource = await discoverMcpResourceIdentifier(request)
      const { code } = await oauthClient.getAuthorizationCodeWithPkce({
        clientId: client_id,
        redirectUri,
        scope: 'openid',
        codeChallenge: pkce.codeChallenge,
        codeChallengeMethod: 'S256',
        resource: mcpResource,
      })
      const tokens = await oauthClient.exchangeCode({
        clientId: client_id,
        code,
        redirectUri,
        codeVerifier: pkce.codeVerifier,
        resource: mcpResource,
      })

      // WHEN: The admin-OAuth client lists tools
      await mcpClient.connect('http', tokens.access_token)
      const { tools } = await mcpClient.listTools()

      // THEN: The admin-only delete tool is visible, proving role inheritance
      expect(mcpClient.findTool(tools, 'crm_contacts_delete')).toBeDefined()
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-007: an expired or revoked token is rejected with 401',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: oauth2 mode
      await startServerWithSchema(
        { name: 'crm', auth: { strategies: [{ type: 'emailAndPassword' }] } },
        { env: { MCP_ENABLED: 'true', MCP_AUTH_STRATEGY: 'oauth2' } }
      )

      // WHEN: A bogus (expired-shaped) token is used as bearer
      const expiredToken = `expired_${randomOpaqueToken()}`
      const response = await request.post('/mcp', {
        headers: buildMcpRequestHeaders('server/discover', {}, expiredToken),
        data: buildMcpRequestBody(1, 'server/discover', {}),
      })

      // THEN: 401 (the OAuth-server cannot introspect an unknown token to active=true)
      expect(response.status()).toBe(401)
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-009: a token whose subject is not a user is refused, not defaulted to a role',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      oauthClient,
      request,
      executeQuery,
    }) => {
      // GIVEN: oauth2 mode and a client authorised for the client_credentials
      // grant. Such a grant has no user behind it, so the provider sets the
      // token's `sub` to the CLIENT id — a value that names no row in
      // `auth.user`.
      await startServerWithSchema(
        { name: 'crm', auth: { strategies: [{ type: 'emailAndPassword' }] } },
        { env: { MCP_ENABLED: 'true', MCP_AUTH_STRATEGY: 'oauth2' } }
      )
      await createAuthenticatedAdmin({
        email: 'cc-admin@example.com',
        password: 'SuperSecret123!',
        name: 'CC Admin',
      })
      const mcpResource = await discoverMcpResourceIdentifier(request)
      const { client_id, client_secret } = await oauthClient.registerClient({
        clientName: 'machine-client',
        redirectUris: ['http://localhost:33418/cb-cc'],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'client_secret_post',
        grantTypes: ['client_credentials'],
      })
      // Authorise the grant directly. The point under test is the SHAPE of the
      // resulting token, not how the client came to be allowed it.
      await executeQuery(
        `UPDATE auth.oauth_client
         SET client_credentials_scopes = ARRAY['profile']
         WHERE client_id = '${client_id}'`
      )

      // WHEN: A client_credentials token for the MCP resource is presented
      const tokenResponse = await request.post('/api/auth/oauth2/token', {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        data: new URLSearchParams({
          grant_type: 'client_credentials',
          client_id,
          client_secret: client_secret ?? '',
          resource: mcpResource,
        }).toString(),
      })
      expect(tokenResponse.status(), await tokenResponse.text()).toBe(200)
      const { access_token } = (await tokenResponse.json()) as { access_token: string }

      const mcpResponse = await request.post('/mcp', {
        headers: buildMcpRequestHeaders('server/discover', {}, access_token),
        data: buildMcpRequestBody(1, 'server/discover', {}),
      })

      // THEN: 401. The token verifies and introspects as active — it is a
      // genuine, unexpired, unrevoked token from this authorization server — so
      // nothing upstream of Sovrium refuses it. It is the role bridge that
      // does, because it cannot resolve the subject to a user and therefore
      // cannot say what the caller is allowed to do.
      //
      // A subject that resolves to no user has no role, `member` included: `member` is the
      // fallback for a user whose role string is merely unrecognised, never for a machine
      // credential.
      expect(mcpResponse.status()).toBe(401)
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-008: explicit oauth2 strategy with no app.auth fails to start',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN/THEN: oauth2 explicitly requested but Better Auth not wired
      await expect(
        startServerWithSchema(
          { name: 'crm' },
          { env: { MCP_ENABLED: 'true', MCP_AUTH_STRATEGY: 'oauth2' } }
        )
      ).rejects.toThrow(/oauth2|app\.auth|Better Auth/i)
    }
  )

  // A ban is read on every API-key request (APP-AI-MCP-AUTH-TOK-008). An OAuth
  // token is refused after a ban the same way: the ban is read on the request
  // itself, so a token that outlives its session (a refreshed connector) is
  // refused too.
  test(
    'APP-AI-MCP-AUTH-OAUTH-010: a banned account OAuth token is refused 401 on its next call while the ban stands, as the same account API key is, and works again once the ban is lifted',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      createApiKey,
      oauthClient,
      executeQuery,
      request,
    }) => {
      // GIVEN: Marc, a member, holding an API key and an OAuth token that both work
      await startServerWithSchema({ name: 'crm', auth: MCP_AUTH }, { env: { MCP_ENABLED: 'true' } })
      const marc = await createAuthenticatedMember({ email: 'marc@crm.example' })
      const key = await createApiKey({ name: 'mcp-marc' })
      const token = await acquireMcpAccessToken(oauthClient, request)
      const probe = (id: number, credential: string | ReturnType<typeof asApiKey>) =>
        request.post('/mcp', {
          headers: buildMcpRequestHeaders('server/discover', {}, credential),
          data: buildMcpRequestBody(id, 'server/discover', {}),
        })
      expect((await probe(1, token)).status()).toBe(200)
      expect((await probe(2, asApiKey(key.key))).status()).toBe(200)

      // WHEN: Marc's account is banned, and the ban leaves his sessions in place
      await executeQuery('UPDATE auth.user SET banned = true WHERE id = $1', [marc.user.id])

      // THEN: his API key is refused (the control: the ban is read on that request)
      expect((await probe(3, asApiKey(key.key))).status()).toBe(401)

      // AND: his OAuth token is refused too, with the same challenge as no token
      const banned = await probe(4, token)
      expect(banned.status()).toBe(401)
      expect(banned.headers()['www-authenticate'] ?? '').toContain('resource_metadata')

      // WHEN: the ban is lifted
      await executeQuery('UPDATE auth.user SET banned = false WHERE id = $1', [marc.user.id])

      // THEN: the same token works again. A ban written straight to the account
      // suspends access while it stands; the ban action itself also ends the
      // person's connections (-022), which this direct write does not exercise
      expect((await probe(5, token)).status()).toBe(200)
    }
  )

  // An OAuth bearer token is a password-like secret. Over plain http on a public address it can
  // be read on the wire. MCP refuses to start on a public http origin, and the refusal names
  // BASE_URL, the setting to change. A loopback http origin (a developer's machine) and an https
  // origin start.
  test(
    'APP-AI-MCP-AUTH-OAUTH-011: MCP_ENABLED with a BASE_URL on http at a public host refuses to start and says to use https, while an https or a loopback BASE_URL starts',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      const app = { name: 'crm', auth: MCP_AUTH }

      // GIVEN/WHEN: MCP is on, with a public http origin and no insecure opt-out
      // THEN: the boot is refused, naming BASE_URL and https
      await expect(
        startServerWithSchema(app, {
          env: {
            MCP_ENABLED: 'true',
            BASE_URL: 'http://crm.example.com',
            SOVRIUM_ALLOW_INSECURE: '',
          },
        })
      ).rejects.toThrow(/BASE_URL[\s\S]*https/)

      // AND (control): the same app starts with an https origin
      await startServerWithSchema(app, {
        env: {
          MCP_ENABLED: 'true',
          BASE_URL: 'https://crm.example.com',
          SOVRIUM_ALLOW_INSECURE: '',
        },
      })
      expect((await request.get('/.well-known/oauth-protected-resource')).status()).toBe(200)

      // AND (control): and with a loopback http origin
      await startServerWithSchema(app, {
        env: {
          MCP_ENABLED: 'true',
          BASE_URL: 'http://localhost:3000',
          SOVRIUM_ALLOW_INSECURE: '',
        },
      })
      expect((await request.get('/.well-known/oauth-protected-resource')).status()).toBe(200)
    }
  )

  // Without BASE_URL, a server bound to a public interface has no fixed public
  // origin to put in its token addresses. It still starts (the operator may be
  // testing), but it says what to set.
  test(
    'APP-AI-MCP-AUTH-OAUTH-012: MCP_ENABLED with no BASE_URL on a non-loopback bind starts and warns that BASE_URL should be set to the public https address',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, serverOutput, request }) => {
      // GIVEN/WHEN: MCP is on, the server binds every interface, and BASE_URL is unset
      await startServerWithSchema(
        { name: 'crm', auth: MCP_AUTH },
        {
          mode: 'spawn',
          env: { MCP_ENABLED: 'true', SOVRIUM_BIND_HOST: '0.0.0.0', BASE_URL: '' },
        }
      )

      // THEN: it starts
      expect((await request.get('/.well-known/oauth-protected-resource')).status()).toBe(200)

      // AND: one line of its output warns that MCP needs BASE_URL set to the
      // public https address (another feature's BASE_URL warning does not count)
      const mcpWarning = serverOutput()
        .split('\n')
        .filter(
          (line) => line.includes('BASE_URL') && (line.includes('MCP') || line.includes('/mcp'))
        )
      expect(mcpWarning, serverOutput()).toHaveLength(1)
      expect(mcpWarning[0]).toMatch(/https/)
    }
  )

  // Every production deployment sits behind a proxy (a router, Caddy, nginx),
  // so the request reaching the app names the PUBLIC host, not the socket the
  // app listens on. The app must check a bearer token on its own, without
  // calling itself through whatever host the request names.
  // Without a proxy the same check is held by APP-AI-MCP-AUTH-OAUTH-005 and -007.
  test(
    'APP-AI-MCP-AUTH-OAUTH-013: behind a proxy with an https BASE_URL, a made-up bearer token is refused 401 with the same resource_metadata challenge as no token, never 500',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: an app at https://crm.example.com, reached through a proxy that
      // forwards Host and X-Forwarded-Host: crm.example.com and X-Forwarded-Proto: https
      const server = await startServerWithSchema(
        { name: 'crm', auth: MCP_AUTH },
        { env: { MCP_ENABLED: 'true', BASE_URL: PUBLIC_BASE_URL } }
      )
      const publicHost = new URL(PUBLIC_BASE_URL).host

      // AND (control): a call with no token gets the RFC 9728 challenge
      const noToken = await listToolsBehindProxy(server.url, publicHost)
      expect(noToken.status, noToken.body).toBe(401)
      const challenge = noToken.headers['www-authenticate'] ?? ''
      expect(challenge).toMatch(/^Bearer /)
      expect(challenge).toContain(
        `resource_metadata="${PUBLIC_BASE_URL}/.well-known/oauth-protected-resource`
      )

      // WHEN: a client sends a bearer token the app never issued
      const madeUp = await listToolsBehindProxy(
        server.url,
        publicHost,
        `made_up_${randomOpaqueToken()}`
      )

      // THEN: it is refused 401, never 500, with a Bearer challenge pointing at
      // the same resource document, so the client knows to sign in again (an
      // `error="invalid_token"` parameter may ride along, as RFC 6750 allows)
      expect(madeUp.status, madeUp.body).toBe(401)
      const madeUpChallenge = madeUp.headers['www-authenticate'] ?? ''
      expect(madeUpChallenge).toMatch(/^Bearer /)
      const resourceMetadata = /resource_metadata="[^"]*"/.exec(challenge)?.[0]
      expect(resourceMetadata).toBeDefined()
      expect(madeUpChallenge).toContain(resourceMetadata)
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-014: behind a proxy with an https BASE_URL, a genuine OAuth access token is accepted and tools/list answers for the user who signed in',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, playwright, executeQuery, request }) => {
      // GIVEN: an app at https://crm.example.com behind a proxy, and Claire, an
      // admin, who connected a client to it through the OAuth sign-in
      const server = await startServerWithSchema(CRM_WITH_PAYROLL, {
        env: { MCP_ENABLED: 'true', BASE_URL: PUBLIC_BASE_URL },
      })
      const token = await mintTokenBehindHttpsBaseUrl(playwright, server.url, (userId) =>
        executeQuery("UPDATE auth.user SET role = 'admin' WHERE id = $1", [userId])
      )

      // WHEN: the client lists its tools through the proxy with Claire's token
      const proxied = await listToolsBehindProxy(server.url, new URL(PUBLIC_BASE_URL).host, token)

      // THEN: the app answers 200 with Claire's tools: the administrator-only payroll list
      // is among them, so the token was read as hers, not as a guest's
      expect(proxied.status, proxied.body).toBe(200)
      const proxiedTools = toolNamesOf(proxied.body)
      expect(proxiedTools).toContain(ADMIN_PROBE_TOOL)

      // AND: they are exactly the tools the same token lists without a proxy
      const direct = await request.post('/mcp', {
        headers: buildMcpRequestHeaders('tools/list', {}, token),
        data: buildMcpRequestBody(2, 'tools/list', {}),
      })
      expect(direct.status()).toBe(200)
      expect([...proxiedTools].sort()).toEqual([...toolNamesOf(await direct.text())].sort())
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-015: the host a request names never changes the token check: through an unreachable or an unrelated host, a genuine token is still accepted and a made-up one still refused 401',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, playwright, executeQuery }) => {
      // GIVEN: an app at https://crm.example.com, and a genuine token for Claire
      const server = await startServerWithSchema(CRM_WITH_PAYROLL, {
        env: { MCP_ENABLED: 'true', BASE_URL: PUBLIC_BASE_URL },
      })
      const token = await mintTokenBehindHttpsBaseUrl(playwright, server.url, (userId) =>
        executeQuery("UPDATE auth.user SET role = 'admin' WHERE id = $1", [userId])
      )
      const madeUp = `made_up_${randomOpaqueToken()}`

      // WHEN: the requests name a host under `.invalid`, which never resolves.
      // A token check that calls the app back through the host a request
      // names cannot succeed here, so only a check made inside the app passes.
      const genuineUnreachable = await listToolsBehindProxy(
        server.url,
        UNREACHABLE_PUBLIC_HOST,
        token
      )
      const madeUpUnreachable = await listToolsBehindProxy(
        server.url,
        UNREACHABLE_PUBLIC_HOST,
        madeUp
      )

      // THEN: the genuine token is accepted and the made-up one refused 401
      expect(genuineUnreachable.status, genuineUnreachable.body).toBe(200)
      expect(toolNamesOf(genuineUnreachable.body)).toContain(ADMIN_PROBE_TOOL)
      expect(madeUpUnreachable.status, madeUpUnreachable.body).toBe(401)
      expect(madeUpUnreachable.headers['www-authenticate'] ?? '').toContain('resource_metadata')

      // WHEN: the requests name some other real-looking host
      const genuineOther = await listToolsBehindProxy(server.url, 'intranet.example.org', token)
      const madeUpOther = await listToolsBehindProxy(server.url, 'intranet.example.org', madeUp)

      // THEN: the answers are the same
      expect(genuineOther.status, genuineOther.body).toBe(200)
      expect(toolNamesOf(genuineOther.body)).toContain(ADMIN_PROBE_TOOL)
      expect(madeUpOther.status, madeUpOther.body).toBe(401)
    }
  )

  // A DPoP-bound token (RFC 9449) is useless on its own: each call must carry a
  // fresh proof, signed by the client's key, naming the method and the address
  // the call is sent to. So a stolen token cannot be replayed from elsewhere.
  test(
    'APP-AI-MCP-AUTH-OAUTH-016: a DPoP-bound OAuth token is accepted on /mcp with a valid proof, and refused 401 with error="invalid_dpop_proof" when the proof is signed by another key or names another address',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, oauthClient, request }) => {
      // GIVEN: Marc, a member, whose client holds a token bound to its own DPoP key
      const server = await startServerWithSchema(
        { name: 'crm', auth: MCP_AUTH },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedMember({ email: 'marc@crm.example' })
      const clientKey = await newDpopKey()
      const token = await acquireMcpAccessToken(oauthClient, request, clientKey)
      const mcpUrl = new URL('/mcp', server.url).href
      const listTools = (id: number, proof: string) =>
        request.post('/mcp', {
          headers: {
            ...buildMcpRequestHeaders('tools/list', {}),
            Authorization: `DPoP ${token}`,
            DPoP: proof,
          },
          data: buildMcpRequestBody(id, 'tools/list', {}),
        })

      // WHEN: the client lists its tools with a proof for this call
      const accepted = await listTools(1, await dpopProof(clientKey, mcpUrl, token))

      // THEN: the call is answered
      expect(accepted.status(), await accepted.text()).toBe(200)

      // WHEN: someone else replays the token with a proof signed by their own key
      const otherKey = await newDpopKey()
      const wrongKey = await listTools(2, await dpopProof(otherKey, mcpUrl, token))

      // THEN: 401, and the challenge says the proof is what failed
      expect(wrongKey.status()).toBe(401)
      expect(wrongKey.headers()['www-authenticate'] ?? '').toContain('error="invalid_dpop_proof"')

      // WHEN: the right key signs a proof meant for another address
      const wrongAddress = await listTools(
        3,
        await dpopProof(clientKey, 'https://elsewhere.example/mcp', token)
      )

      // THEN: refused the same way
      expect(wrongAddress.status()).toBe(401)
      expect(wrongAddress.headers()['www-authenticate'] ?? '').toContain(
        'error="invalid_dpop_proof"'
      )
    }
  )

  // Behind a proxy the client calls the PUBLIC address, and its proof names
  // that address. The app must check the proof against BASE_URL, never against
  // the address its own listener answers on.
  test(
    'APP-AI-MCP-AUTH-OAUTH-017: behind a proxy with an https BASE_URL, a DPoP proof naming the public /mcp address is accepted, and one naming the listener address is refused 401 with error="invalid_dpop_proof"',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, playwright, executeQuery }) => {
      // GIVEN: an app at https://crm.example.com behind a proxy, and Claire's
      // client holding a token bound to its DPoP key
      const server = await startServerWithSchema(CRM_WITH_PAYROLL, {
        env: { MCP_ENABLED: 'true', BASE_URL: PUBLIC_BASE_URL },
      })
      const clientKey = await newDpopKey()
      const token = await mintTokenBehindHttpsBaseUrl(
        playwright,
        server.url,
        (userId) => executeQuery("UPDATE auth.user SET role = 'admin' WHERE id = $1", [userId]),
        { dpopKey: clientKey }
      )
      const publicHost = new URL(PUBLIC_BASE_URL).host
      const listToolsWithProof = async (proofUrl: string) =>
        postBehindProxy(server.url, '/mcp', {
          publicHost,
          json: buildMcpRequestBody(1, 'tools/list', {}),
          headers: {
            ...buildMcpRequestHeaders('tools/list', {}),
            accept: 'application/json, text/event-stream',
            authorization: `DPoP ${token}`,
            dpop: await dpopProof(clientKey, proofUrl, token),
          },
        })

      // WHEN: the proof names the public address the client called
      const publicProof = await listToolsWithProof(`${PUBLIC_BASE_URL}/mcp`)

      // THEN: the call is answered with Claire's tools
      expect(publicProof.status, publicProof.body).toBe(200)
      expect(toolNamesOf(publicProof.body)).toContain(ADMIN_PROBE_TOOL)

      // WHEN: the proof names the address the app's listener answers on
      const listenerProof = await listToolsWithProof(new URL('/mcp', server.url).href)

      // THEN: it is refused: the request's own address never decides the check
      expect(listenerProof.status, listenerProof.body).toBe(401)
      expect(listenerProof.headers['www-authenticate'] ?? '').toContain(
        'error="invalid_dpop_proof"'
      )
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-018: a client of an older protocol revision signed in by OAuth completes the handshake and lists the tools of the account that signed in',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, oauthClient, request }) => {
      // GIVEN: an app with a table, MCP on, and a member who
      // connected a client by OAuth
      await startServerWithSchema(
        {
          name: 'crm',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'email' }] }],
        },
        { env: { MCP_ENABLED: 'true', MCP_AUTH_STRATEGY: 'oauth2' } }
      )
      await createAuthenticatedMember({ email: 'margaux@atelier-crm.example' })
      const token = await acquireMcpAccessToken(oauthClient, request)
      const bearer = { Authorization: `Bearer ${token}` }

      // WHEN: the client speaks the 2025-06-18 revision, as Claude Desktop does
      const handshake = await postLegacy(request, bearer, {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'claude-ai', version: '0.1.0' },
        },
      })
      const listed = await postLegacy(
        request,
        bearer,
        { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
        '2025-06-18'
      )

      // THEN: the handshake is answered in that revision, and the catalogue is
      // the member's: she may create a contact, so the create tool is there
      expect(handshake.result?.protocolVersion).toBe('2025-06-18')
      const names = (listed.result?.tools ?? []).map((tool) => tool.name)
      expect(names).toContain('crm_contacts_create')

      // AND: without the token, the same request is challenged exactly as a
      // current client's is, so Claude starts its sign-in
      const anonymous = await request.post('/mcp', {
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        data: {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-06-18',
            capabilities: {},
            clientInfo: { name: 'x', version: '1' },
          },
        },
      })
      expect(anonymous.status()).toBe(401)
      expect(anonymous.headers()['www-authenticate'] ?? '').toContain('resource_metadata=')
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-019: with MCP_MOUNT_PATH set, the challenge, the protected-resource document and the token audience all name the address MCP is mounted at, and a token for it is accepted there',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
      mcpClient,
      request,
    }) => {
      // GIVEN: an app whose operator mounts MCP at /api/mcp
      await startServerWithSchema(
        { name: 'crm', auth: { strategies: [{ type: 'emailAndPassword' }] } },
        { env: { MCP_ENABLED: 'true', MCP_AUTH_STRATEGY: 'oauth2', MCP_MOUNT_PATH: '/api/mcp' } }
      )
      await createAuthenticatedMember({ email: 'margaux@atelier-crm.example' })

      // WHEN: a client calls the mounted address without a token
      const challenged = await request.post('/api/mcp', {
        headers: buildMcpRequestHeaders('server/discover', {}),
        data: buildMcpRequestBody(1, 'server/discover', {}),
      })

      // THEN: the challenge points at the protected-resource document for that
      // address (RFC 9728 path insertion), not at the default /mcp
      expect(challenged.status()).toBe(401)
      const metadataUrl = new URL(
        /resource_metadata="([^"]+)"/.exec(challenged.headers()['www-authenticate'] ?? '')?.[1] ??
          'http://missing.invalid/'
      )
      expect(metadataUrl.pathname).toBe('/.well-known/oauth-protected-resource/api/mcp')

      // AND: that document names the mounted address, on the app's own origin,
      // as the resource — the URL the person pasted into Claude, exactly
      const metadata = await request.get(metadataUrl.pathname)
      expect(metadata.status()).toBe(200)
      const resource = ((await metadata.json()) as { resource?: string }).resource
      expect(resource).toBe(`${metadataUrl.origin}/api/mcp`)

      // AND WHEN: the client signs the member in for that resource
      const redirectUri = 'http://localhost:33418/cb-mounted'
      const { client_id } = await oauthClient.registerClient({
        clientName: 'mounted-client',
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
        resource,
      })
      const tokens = await oauthClient.exchangeCode({
        clientId: client_id,
        code,
        redirectUri,
        codeVerifier: pkce.codeVerifier,
        resource,
      })

      // THEN: the token is accepted at the mounted address
      await mcpClient.connect('http', tokens.access_token, { mountPath: '/api/mcp' })
      const discovered = await mcpClient.discover()
      expect(discovered.supportedVersions).toContain('2026-07-28')
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-020: the consent screen names every table the account can use and every manual automation it may start, a table it reaches only through a group included, exactly those its MCP tools serve',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      oauthClient,
      mcpClient,
      request,
    }) => {
      // GIVEN: an office app with MCP on, no AI-specific key, and two tables — `shifts`,
      // which every member may use, and `payslips`, which only the `payroll`
      // group may use — and two members: Marc, in that group, and Nina, not
      // AND: two manual automations — `hand-over-shift`, which members may
      // start, and `close-payroll`, which only admins may start
      const password = 'Office-Consent-2026!'
      await startServerWithSchema(
        {
          name: 'office',
          auth: { ...MCP_AUTH, groups: [{ name: 'payroll' }] },
          tables: [
            {
              name: 'shifts',
              fields: [{ name: 'shift', type: 'single-line-text' as const }],
              permissions: {
                read: ['admin', 'member'],
                create: ['admin', 'member'],
                update: ['admin', 'member'],
                delete: ['admin', 'member'],
              },
            },
            {
              name: 'payslips',
              fields: [{ name: 'employee', type: 'single-line-text' as const }],
              permissions: {
                read: ['admin', 'group:payroll'],
                create: ['admin', 'group:payroll'],
                update: ['admin', 'group:payroll'],
                delete: ['admin'],
              },
            },
          ],
          automations: [
            {
              name: 'hand-over-shift',
              trigger: { type: 'manual' as const, requiredRole: 'member' },
              permissions: { trigger: ['admin', 'member'] },
              actions: [
                {
                  name: 'markHandedOver',
                  type: 'state' as const,
                  operator: 'set' as const,
                  props: { key: 'shift_handed_over', value: 'true' },
                },
              ],
            },
            {
              name: 'close-payroll',
              trigger: { type: 'manual' as const },
              permissions: { trigger: ['admin'] },
              actions: [
                {
                  name: 'markClosed',
                  type: 'state' as const,
                  operator: 'set' as const,
                  props: { key: 'payroll_closed', value: 'true' },
                },
              ],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      const admin = { email: 'ines@office.example', password, name: 'Inès Morel' }
      const marc = { email: 'marc@office.example', password, name: 'Marc Petit' }
      const nina = { email: 'nina@office.example', password, name: 'Nina Roux' }
      await createAuthenticatedAdmin(admin)
      const { user: marcUser } = await createAuthenticatedMember(marc)
      await createAuthenticatedMember(nina)
      await signIn(admin)
      const listed = await request.get('/api/auth/organization/list-teams')
      const { teams } = (await listed.json()) as { teams: readonly { id: string; name: string }[] }
      const payroll = teams.find((team) => team.name === 'payroll')
      expect(payroll, 'the payroll group exists').toBeDefined()
      const joined = await request.post('/api/auth/organization/add-team-member', {
        data: { teamId: payroll!.id, userId: marcUser.id },
      })
      expect(joined.status()).toBe(200)
      const { client_id: claudeId } = await oauthClient.registerClient({
        clientName: 'Claude',
        redirectUris: ['http://localhost:33418/cb-consent-reach'],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })

      /** The tables a person's consent screen names, and those her MCP tools serve. */
      const reachOf = async (person: { readonly email: string; readonly password: string }) => {
        await signIn(person)
        // WHEN: she opens the consent screen for the client
        const consent = await request.get(`/oauth/consent?client_id=${claudeId}`)
        expect(consent.status()).toBe(200)
        const html = await consent.text()
        const list = /<ul[^>]*data-testid="oauth-consent-tables"[^>]*>([\s\S]*?)<\/ul>/.exec(html)
        const named = [...(list?.[1] ?? '').matchAll(/<li[^>]*>([^<]*)<\/li>/g)]
          .map((match) => match[1]!.trim())
          .sort()
        const automationList =
          /<ul[^>]*data-testid="oauth-consent-automations"[^>]*>([\s\S]*?)<\/ul>/.exec(html)
        const namedAutomations = [
          ...(automationList?.[1] ?? '').matchAll(/<li[^>]*>([^<]*)<\/li>/g),
        ]
          .map((match) => match[1]!.trim())
          .sort()
        // AND: signs the client in, and the client lists its tools as her
        const token = await acquireMcpAccessToken(oauthClient, request)
        await mcpClient.connect('http', token)
        const { tools } = await mcpClient.listTools()
        const served = ['payslips', 'shifts'].filter((table) =>
          tools.some((tool) => tool.name.startsWith(`office_${table}_`))
        )
        const servedAutomations = ['close-payroll', 'hand-over-shift'].filter((name) =>
          tools.some((tool) => tool.name === `office_automation_${name}`)
        )
        return { named, served, namedAutomations, servedAutomations }
      }

      const marcReach = await reachOf(marc)
      const ninaReach = await reachOf(nina)

      // THEN: the tools serve Marc both tables — payslips through his group —
      // and Nina only shifts (the control: the group grant is real)
      expect(marcReach.served).toEqual(['payslips', 'shifts'])
      expect(ninaReach.served).toEqual(['shifts'])

      // AND: each consent screen names exactly the tables that person's tools
      // serve — Marc's names payslips, which he reaches only through the group
      expect(marcReach.named).toEqual(marcReach.served)
      expect(ninaReach.named).toEqual(ninaReach.served)

      // AND: each names the automation members may start, and not the admins' one,
      // exactly as the tools serve them
      expect(marcReach.servedAutomations).toEqual(['hand-over-shift'])
      expect(ninaReach.servedAutomations).toEqual(['hand-over-shift'])
      expect(marcReach.namedAutomations).toEqual(marcReach.servedAutomations)
      expect(ninaReach.namedAutomations).toEqual(ninaReach.servedAutomations)
    }
  )

  // ── What ends a connection (ADR-029 A1.2) ───────────────────────────────
  //
  // A connection is the refresh grant a person gave a client on the consent
  // screen. Each spec below connects one, proves it works (a tool call and a
  // refresh), applies one event, and reads both halves again: the refresh
  // grant, and a tool call with the access token the connector still holds,
  // which has not expired. The connector is a context that carries no cookie,
  // as an MCP client carries none.

  test(
    'APP-AI-MCP-AUTH-OAUTH-021: signing out of the app does not disconnect a connector: the access token of the ended session is refused, but the refresh grant yields a new one and a tool call with it succeeds',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
      request,
      executeQuery,
      playwright,
    }) => {
      // GIVEN: Claire, a member, has connected Claude to the contacts book,
      // and its tool call works
      const server = await startServerWithSchema(CONTACTS_BOOK, { env: { MCP_ENABLED: 'true' } })
      const claire = await createAuthenticatedMember({ email: 'claire@crm.example' })
      const claude = await connectClient(oauthClient, request)
      const connector = await openConnector(playwright, server.url)
      try {
        await expectToolCallServed(await callContactsList(connector, claude.accessToken, 1))

        // WHEN: Claire signs out of the app, on every device she was signed in on
        const signedOutEverywhere = await request.post('/api/auth/revoke-sessions')
        expect(signedOutEverywhere.status()).toBe(200)
        const sessions = await executeQuery(
          'SELECT count(*)::int AS count FROM auth.session WHERE user_id = $1',
          [claire.user.id]
        )
        expect(sessions.rows[0].count, 'Claire holds no session any more').toBe(0)

        // THEN: the access token issued in that session is refused: it follows its session
        expect((await callContactsList(connector, claude.accessToken, 2)).status()).toBe(401)

        // AND: the connector's refresh grant still yields a new access token
        const refreshed = await refreshConnector(connector, claude)
        expect(refreshed.status(), await refreshed.text()).toBe(200)
        const { access_token: newToken } = (await refreshed.json()) as {
          readonly access_token: string
        }

        // AND: a tool call with it succeeds, as Claire, without her signing in again
        await expectToolCallServed(await callContactsList(connector, newToken, 3))
      } finally {
        await connector.dispose()
      }
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-022: banning an account ends its connections: the refresh grant and the unexpired access token are both refused, and lifting the ban does not bring them back',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      adminBanUser,
      adminUnbanUser,
      oauthClient,
      request,
      playwright,
    }) => {
      // GIVEN: Inès administers the contacts book; Marc, a member, has
      // connected Claude, whose tool call and refresh both work
      const server = await startServerWithSchema(CONTACTS_BOOK, { env: { MCP_ENABLED: 'true' } })
      const ines = { email: 'ines@crm.example', password: 'Ines-Admin-2026!', name: 'Inès Morel' }
      await createAuthenticatedAdmin(ines)
      const marc = await createAuthenticatedMember({ email: 'marc@crm.example' })
      const claude = await connectClient(oauthClient, request)
      const connector = await openConnector(playwright, server.url)
      try {
        await expectToolCallServed(await callContactsList(connector, claude.accessToken, 1))

        // WHEN: Inès bans Marc's account
        await signIn(ines)
        await adminBanUser(marc.user.id)

        // THEN: a tool call with the access token Claude still holds is refused
        expect((await callContactsList(connector, claude.accessToken, 2)).status()).toBe(401)

        // AND: the refresh grant is refused: the connection has ended
        const refused = await refreshConnector(connector, claude)
        expect(refused.status()).toBe(400)
        expect(await oauthErrorOf(refused)).toBe('invalid_grant')

        // WHEN: Inès lifts the ban
        await adminUnbanUser(marc.user.id)

        // THEN: neither comes back: a ban ends the connection, Marc connects again
        expect((await callContactsList(connector, claude.accessToken, 3)).status()).toBe(401)
        const stillRefused = await refreshConnector(connector, claude)
        expect(stillRefused.status()).toBe(400)
        expect(await oauthErrorOf(stillRefused)).toBe('invalid_grant')
      } finally {
        await connector.dispose()
      }
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-023: resetting an account password through the emailed link ends its connections: the refresh grant and the unexpired access token are both refused',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
      request,
      playwright,
      mailpit,
    }) => {
      // GIVEN: Lucie, a member, has connected Claude, whose tool call works
      const server = await startServerWithSchema(CONTACTS_BOOK, { env: { MCP_ENABLED: 'true' } })
      const address = mailpit.email('lucie.reset')
      await createAuthenticatedMember({ email: address, password: 'Lucie-Before-2026!' })
      const claude = await connectClient(oauthClient, request)
      const connector = await openConnector(playwright, server.url)
      try {
        await expectToolCallServed(await callContactsList(connector, claude.accessToken, 1))

        // WHEN: Lucie resets her password through the link the app emails her
        const asked = await request.post('/api/auth/request-password-reset', {
          data: { email: address },
        })
        expect(asked.status()).toBe(200)
        const mail = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === address && /reset/i.test(e.Subject)
        )
        const token = extractTokenFromUrl(mail.HTML, 'token')
        expect(token, 'the reset mail carries its token').not.toBeNull()
        const reset = await request.post('/api/auth/reset-password', {
          data: { token, newPassword: 'Lucie-After-2026!' },
        })
        expect(reset.status()).toBe(200)

        // THEN: a tool call with the access token Claude still holds is refused
        expect((await callContactsList(connector, claude.accessToken, 2)).status()).toBe(401)

        // AND: the refresh grant is refused: whoever held her password lost it
        const refused = await refreshConnector(connector, claude)
        expect(refused.status()).toBe(400)
        expect(await oauthErrorOf(refused)).toBe('invalid_grant')
      } finally {
        await connector.dispose()
      }
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-024: a person who deletes her account through the confirmation link ends her connections: the refresh grant and the unexpired access token are both refused',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
      request,
      playwright,
      mailpit,
    }) => {
      // GIVEN: Karim, a member, has connected Claude, whose tool call works
      const server = await startServerWithSchema(CONTACTS_BOOK, { env: { MCP_ENABLED: 'true' } })
      const address = mailpit.email('karim.leaving')
      await createAuthenticatedMember({ email: address, password: 'Karim-Leaving-2026!' })
      const claude = await connectClient(oauthClient, request)
      const connector = await openConnector(playwright, server.url)
      try {
        await expectToolCallServed(await callContactsList(connector, claude.accessToken, 1))

        // WHEN: Karim asks to delete his account and follows the confirmation link
        const asked = await request.post('/api/auth/delete-user', {
          data: { callbackURL: '/goodbye' },
        })
        expect(asked.status()).toBe(200)
        const mail = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === address && /deletion/i.test(e.Subject)
        )
        const href = extractUrlFromEmail(mail.HTML, /delete-user\/callback/)
        expect(href, 'the confirmation mail carries the deletion link').not.toBeNull()
        const link = new URL((href ?? '').replaceAll('&amp;', '&'))
        const confirmed = await request.get(`${link.pathname}${link.search}`, { maxRedirects: 0 })
        expect(confirmed.status()).toBeLessThan(400)

        // THEN: a tool call with the access token Claude still holds is refused
        expect((await callContactsList(connector, claude.accessToken, 2)).status()).toBe(401)

        // AND: the refresh grant is refused
        const refused = await refreshConnector(connector, claude)
        expect(refused.status()).toBe(400)
        expect(await oauthErrorOf(refused)).toBe('invalid_grant')
      } finally {
        await connector.dispose()
      }
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-025: a person whose role changes is served the new role tools on the connector next call, without reconnecting, and never the old role tools again',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      signIn,
      adminSetRole,
      oauthClient,
      request,
      playwright,
    }) => {
      // GIVEN: Claire administers the contacts book and has connected Claude,
      // which lists the administrator-only payroll list among its tools
      const server = await startServerWithSchema(CONTACTS_BOOK, { env: { MCP_ENABLED: 'true' } })
      const claire = await createAuthenticatedAdmin({
        email: 'claire@crm.example',
        password: 'Claire-Admin-2026!',
        name: 'Claire Martin',
      })
      const claude = await connectClient(oauthClient, request)
      const connector = await openConnector(playwright, server.url)
      try {
        const before = await toolsListedFor(connector, claude.accessToken, 1)
        expect(before.names).toContain(ADMIN_PROBE_TOOL)

        // WHEN: Inès, another administrator, makes Claire a member
        const ines = { email: 'ines@crm.example', password: 'Ines-Admin-2026!', name: 'Inès Morel' }
        await createAuthenticatedAdmin(ines)
        await signIn(ines)
        await adminSetRole(claire.user.id, 'member')

        // THEN: the connector's next call, with the token it already holds, is
        // never served the administrator's tools: either the token is refused
        // or it lists a member's tools
        const next = await toolsListedFor(connector, claude.accessToken, 2)
        expect(next.names).not.toContain(ADMIN_PROBE_TOOL)
        if (next.status === 200) expect(next.names).toContain('crm_contacts_list')
        else expect(next.status).toBe(401)

        // AND: the connector keeps working without Claire reconnecting: its
        // refresh grant yields a token that lists a member's tools
        const refreshed = await refreshConnector(connector, claude)
        expect(refreshed.status(), await refreshed.text()).toBe(200)
        const { access_token: newToken } = (await refreshed.json()) as {
          readonly access_token: string
        }
        const after = await toolsListedFor(connector, newToken, 3)
        expect(after.status).toBe(200)
        expect(after.names).toContain('crm_contacts_list')
        expect(after.names).not.toContain(ADMIN_PROBE_TOOL)
      } finally {
        await connector.dispose()
      }
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-026: erasing an account with an active connector hard-deletes its consents, refresh tokens and stored access tokens, and the connector is refused',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
      request,
      executeQuery,
      playwright,
    }) => {
      // GIVEN: Sofia, a member, has connected Claude; her consent and refresh
      // token are stored (the positive control for the erasure below)
      const server = await startServerWithSchema(CONTACTS_BOOK, { env: { MCP_ENABLED: 'true' } })
      const sofia = await createAuthenticatedMember({ email: 'sofia@crm.example' })
      const claude = await connectClient(oauthClient, request)
      const connector = await openConnector(playwright, server.url)
      const countOf = async (sql: string, value: string): Promise<number> =>
        (await executeQuery(sql, [value])).rows[0].count as number
      try {
        await expectToolCallServed(await callContactsList(connector, claude.accessToken, 1))
        expect(
          await countOf(
            'SELECT count(*)::int AS count FROM auth.oauth_consent WHERE user_id = $1',
            sofia.user.id
          )
        ).toBe(1)
        expect(
          await countOf(
            'SELECT count(*)::int AS count FROM auth.oauth_refresh_token WHERE user_id = $1',
            sofia.user.id
          )
        ).toBeGreaterThan(0)

        // WHEN: she asks for her account to be erased, and the erasure runs
        const scheduled = await request.post('/api/account/delete', {
          headers: { 'Content-Type': 'application/json' },
          data: { confirm: true },
        })
        expect(scheduled.status()).toBe(202)
        await executeQuery(
          `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
          [sofia.user.id]
        )
        const purged = await request.post('/api/account/purge-due', {
          headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
        })
        expect(purged.status()).toBe(200)

        // THEN: no consent, refresh token or stored access token of hers
        // survives, not even one whose account reference was merely cleared
        expect(
          await countOf(
            'SELECT count(*)::int AS count FROM auth.oauth_consent WHERE client_id = $1',
            claude.clientId
          )
        ).toBe(0)
        expect(
          await countOf(
            'SELECT count(*)::int AS count FROM auth.oauth_refresh_token WHERE client_id = $1',
            claude.clientId
          )
        ).toBe(0)
        expect(
          await countOf(
            'SELECT count(*)::int AS count FROM auth.oauth_access_token WHERE client_id = $1',
            claude.clientId
          )
        ).toBe(0)

        // AND: the connector is refused, its refresh grant and its access token alike
        expect((await callContactsList(connector, claude.accessToken, 2)).status()).toBe(401)
        const refused = await refreshConnector(connector, claude)
        expect(refused.status()).toBe(400)
        expect(await oauthErrorOf(refused)).toBe('invalid_grant')
      } finally {
        await connector.dispose()
      }
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-027: an administrator with a passkey and no password keeps a working connector after all her sessions have ended: the refresh grant yields a token that lists her administrator tools',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      oauthClient,
      request,
      executeQuery,
      playwright,
    }) => {
      // GIVEN: Hélène administers the contacts book and has connected Claude
      const server = await startServerWithSchema(CONTACTS_BOOK, { env: { MCP_ENABLED: 'true' } })
      const helene = await createAuthenticatedAdmin({
        email: 'helene@crm.example',
        password: 'Helene-Admin-2026!',
        name: 'Hélène Dubois',
      })
      const claude = await connectClient(oauthClient, request)
      const connector = await openConnector(playwright, server.url)
      try {
        expect((await toolsListedFor(connector, claude.accessToken, 1)).names).toContain(
          ADMIN_PROBE_TOOL
        )

        // GIVEN: her only way in is a passkey: her account holds no password
        await executeQuery(
          "DELETE FROM auth.account WHERE user_id = $1 AND provider_id = 'credential'",
          [helene.user.id]
        )

        // WHEN: every session of hers ends (it expires; no password can open another)
        await executeQuery('DELETE FROM auth.session WHERE user_id = $1', [helene.user.id])

        // THEN: the access token of the ended session is refused
        expect((await toolsListedFor(connector, claude.accessToken, 2)).status).toBe(401)

        // AND: the refresh grant still yields a new token, with no session at all
        const refreshed = await refreshConnector(connector, claude)
        expect(refreshed.status(), await refreshed.text()).toBe(200)
        const { access_token: newToken } = (await refreshed.json()) as {
          readonly access_token: string
        }

        // AND: it lists her administrator tools: the connector is still hers
        const after = await toolsListedFor(connector, newToken, 3)
        expect(after.status).toBe(200)
        expect(after.names).toContain(ADMIN_PROBE_TOOL)
      } finally {
        await connector.dispose()
      }
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-028: a plain password change keeps the connector, and a password change that signs out the other devices ends it: its refresh grant is refused',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
      request,
      playwright,
    }) => {
      // GIVEN: Rémi, a member, has connected Claude, whose tool call works
      const server = await startServerWithSchema(CONTACTS_BOOK, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedMember({ email: 'remi@crm.example', password: 'Remi-First-2026!' })
      const claude = await connectClient(oauthClient, request)
      const connector = await openConnector(playwright, server.url)
      try {
        await expectToolCallServed(await callContactsList(connector, claude.accessToken, 1))

        // WHEN: Rémi changes his password, keeping his other devices signed in
        const kept = await request.post('/api/auth/change-password', {
          data: { currentPassword: 'Remi-First-2026!', newPassword: 'Remi-Second-2026!' },
        })
        expect(kept.status(), await kept.text()).toBe(200)

        // THEN: the connector keeps working: its tool call is served, and its
        // refresh grant yields new tokens
        await expectToolCallServed(await callContactsList(connector, claude.accessToken, 2))
        const refreshed = await refreshConnector(connector, claude)
        expect(refreshed.status(), await refreshed.text()).toBe(200)
        const renewed = (await refreshed.json()) as {
          readonly access_token: string
          readonly refresh_token: string
        }
        const stillConnected = {
          ...claude,
          accessToken: renewed.access_token,
          refreshToken: renewed.refresh_token,
        }

        // WHEN: he changes it again and asks to sign out his other devices,
        // as a person does when someone else may hold the account
        const shutOut = await request.post('/api/auth/change-password', {
          data: {
            currentPassword: 'Remi-Second-2026!',
            newPassword: 'Remi-Third-2026!',
            revokeOtherSessions: true,
          },
        })
        expect(shutOut.status(), await shutOut.text()).toBe(200)

        // THEN: the connection has ended: the newest refresh grant is refused,
        // and so is a tool call with the newest access token
        const refused = await refreshConnector(connector, stillConnected)
        expect(refused.status()).toBe(400)
        expect(await oauthErrorOf(refused)).toBe('invalid_grant')
        expect((await callContactsList(connector, stillConnected.accessToken, 3)).status()).toBe(
          401
        )
      } finally {
        await connector.dispose()
      }
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-029: an administrator setting an account password ends its connections: the refresh grant and the unexpired access token are both refused',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      oauthClient,
      request,
      playwright,
    }) => {
      // GIVEN: Yanis, a member, has connected Claude, whose tool call works
      const server = await startServerWithSchema(CONTACTS_BOOK, { env: { MCP_ENABLED: 'true' } })
      const yanis = await createAuthenticatedMember({ email: 'yanis@crm.example' })
      const claude = await connectClient(oauthClient, request)
      const connector = await openConnector(playwright, server.url)
      try {
        await expectToolCallServed(await callContactsList(connector, claude.accessToken, 1))

        // WHEN: Inès, an administrator, sets a new password on his account
        await createAuthenticatedAdmin({
          email: 'ines.password@crm.example',
          password: 'Ines-Admin-2026!',
          name: 'Inès Morel',
        })
        const set = await request.post('/api/auth/admin/set-user-password', {
          data: { userId: yanis.user.id, newPassword: 'Yanis-Given-2026!' },
        })
        expect(set.status(), await set.text()).toBe(200)

        // THEN: a tool call with the access token Claude still holds is refused
        expect((await callContactsList(connector, claude.accessToken, 2)).status()).toBe(401)

        // AND: the refresh grant is refused: the connection has ended
        const refused = await refreshConnector(connector, claude)
        expect(refused.status()).toBe(400)
        expect(await oauthErrorOf(refused)).toBe('invalid_grant')
      } finally {
        await connector.dispose()
      }
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-030: banning an account through the automation ban action ends its connections as the administrator ban does, and lifting the ban does not bring them back',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
      request,
      playwright,
    }) => {
      // GIVEN: a contacts book whose security desk bans and reinstates accounts
      // through two automations, and Odile, a member, who has connected Claude
      const server = await startServerWithSchema(
        {
          ...CONTACTS_BOOK,
          automations: [
            {
              name: 'suspend-account',
              trigger: { type: 'webhook' as const, method: 'POST' as const },
              actions: [
                {
                  name: 'banUser',
                  type: 'auth' as const,
                  operator: 'banUser' as const,
                  props: { userId: '{{trigger.data.userId}}', reason: 'Credential compromise' },
                },
              ],
            },
            {
              name: 'reinstate-account',
              trigger: { type: 'webhook' as const, method: 'POST' as const },
              actions: [
                {
                  name: 'unbanUser',
                  type: 'auth' as const,
                  operator: 'unbanUser' as const,
                  props: { userId: '{{trigger.data.userId}}' },
                },
              ],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      const odile = await createAuthenticatedMember({ email: 'odile@crm.example' })
      const claude = await connectClient(oauthClient, request)
      const connector = await openConnector(playwright, server.url)
      try {
        await expectToolCallServed(await callContactsList(connector, claude.accessToken, 1))

        // WHEN: the security desk's automation bans her account
        const banned = await connector.post('/api/automations/suspend-account/webhook', {
          data: { userId: odile.user.id },
        })
        expect(banned.status(), await banned.text()).toBe(200)

        // THEN: the refresh grant is refused: the connection has ended
        const refused = await refreshConnector(connector, claude)
        expect(refused.status()).toBe(400)
        expect(await oauthErrorOf(refused)).toBe('invalid_grant')

        // WHEN: the desk reinstates her
        const reinstated = await connector.post('/api/automations/reinstate-account/webhook', {
          data: { userId: odile.user.id },
        })
        expect(reinstated.status(), await reinstated.text()).toBe(200)

        // THEN: neither half comes back: the access token Claude still holds is
        // refused, and so is the refresh grant; Odile connects again
        expect((await callContactsList(connector, claude.accessToken, 2)).status()).toBe(401)
        const stillRefused = await refreshConnector(connector, claude)
        expect(stillRefused.status()).toBe(400)
        expect(await oauthErrorOf(stillRefused)).toBe('invalid_grant')
      } finally {
        await connector.dispose()
      }
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-031: turning on two-step verification ends the account connections, as it ends its other sessions and API keys: the refresh grant is refused',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
      request,
      playwright,
    }) => {
      // GIVEN: a contacts book offering two-step verification, and Basile, a
      // member who has connected Claude, whose tool call and refresh work
      const server = await startServerWithSchema(
        { ...CONTACTS_BOOK, auth: { ...MCP_AUTH, twoFactor: { issuer: 'CRM' } } },
        { env: { MCP_ENABLED: 'true' } }
      )
      const password = 'Basile-Secure-2026!'
      await createAuthenticatedMember({ email: 'basile@crm.example', password })
      const claude = await connectClient(oauthClient, request)
      const connector = await openConnector(playwright, server.url)
      try {
        await expectToolCallServed(await callContactsList(connector, claude.accessToken, 1))

        // WHEN: Basile protects his account with an authenticator app
        const enabled = await request.post('/api/auth/two-factor/enable', { data: { password } })
        expect(enabled.status(), await enabled.text()).toBe(200)
        const secret = ((await enabled.json()) as { readonly totpURI: string }).totpURI.match(
          /secret=([A-Z2-7]+)/
        )?.[1]
        expect(secret, 'the enrolment hands out a secret').toBeDefined()
        const confirmed = await request.post('/api/auth/two-factor/verify-totp', {
          data: { code: generateSync({ secret: secret! }) },
        })
        expect(confirmed.status(), await confirmed.text()).toBe(200)

        // THEN: the connection given before the account was protected has
        // ended: the refresh grant is refused, and so is the access token
        const refused = await refreshConnector(connector, claude)
        expect(refused.status()).toBe(400)
        expect(await oauthErrorOf(refused)).toBe('invalid_grant')
        expect((await callContactsList(connector, claude.accessToken, 2)).status()).toBe(401)
      } finally {
        await connector.dispose()
      }
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-032: an administrator lifting a ban through the unban action ends the account connections, even those a ban written directly left standing',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      adminUnbanUser,
      oauthClient,
      request,
      playwright,
      executeQuery,
    }) => {
      // GIVEN: Inès administers the contacts book; Théo, a member, has
      // connected Claude, whose tool call works
      const server = await startServerWithSchema(CONTACTS_BOOK, { env: { MCP_ENABLED: 'true' } })
      const ines = { email: 'ines@crm.example', password: 'Ines-Admin-2026!', name: 'Inès Morel' }
      await createAuthenticatedAdmin(ines)
      const theo = await createAuthenticatedMember({ email: 'theo@crm.example' })
      const claude = await connectClient(oauthClient, request)
      const connector = await openConnector(playwright, server.url)
      try {
        await expectToolCallServed(await callContactsList(connector, claude.accessToken, 1))

        // AND: Théo's account is banned by a write to the account itself, not
        // through a ban action: the connection is not ended, only held off by
        // the live ban check while the ban stands
        await executeQuery('UPDATE auth.user SET banned = true WHERE id = $1', [theo.user.id])
        expect((await callContactsList(connector, claude.accessToken, 2)).status()).toBe(401)

        // WHEN: Inès lifts the ban through the unban action
        await signIn(ines)
        await adminUnbanUser(theo.user.id)

        // THEN: the connection does not come back: the access token Claude still
        // holds is refused, and so is the refresh grant; Théo connects again
        expect((await callContactsList(connector, claude.accessToken, 3)).status()).toBe(401)
        const refused = await refreshConnector(connector, claude)
        expect(refused.status()).toBe(400)
        expect(await oauthErrorOf(refused)).toBe('invalid_grant')
      } finally {
        await connector.dispose()
      }
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-033: the automation unban action ends the account connections as the administrator one does, even those a ban written directly left standing',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
      request,
      playwright,
      executeQuery,
    }) => {
      // GIVEN: a contacts book whose security desk reinstates accounts through
      // an automation, and Salomé, a member, who has connected Claude
      const server = await startServerWithSchema(
        {
          ...CONTACTS_BOOK,
          automations: [
            {
              name: 'reinstate-account',
              trigger: { type: 'webhook' as const, method: 'POST' as const },
              actions: [
                {
                  name: 'unbanUser',
                  type: 'auth' as const,
                  operator: 'unbanUser' as const,
                  props: { userId: '{{trigger.data.userId}}' },
                },
              ],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      const salome = await createAuthenticatedMember({ email: 'salome@crm.example' })
      const claude = await connectClient(oauthClient, request)
      const connector = await openConnector(playwright, server.url)
      try {
        await expectToolCallServed(await callContactsList(connector, claude.accessToken, 1))

        // AND: her account is banned by a write to the account itself, which
        // leaves the connection standing, held off while the ban stands
        await executeQuery('UPDATE auth.user SET banned = true WHERE id = $1', [salome.user.id])
        expect((await callContactsList(connector, claude.accessToken, 2)).status()).toBe(401)

        // WHEN: the security desk's automation lifts the ban
        const reinstated = await connector.post('/api/automations/reinstate-account/webhook', {
          data: { userId: salome.user.id },
        })
        expect(reinstated.status(), await reinstated.text()).toBe(200)

        // THEN: the connection does not come back: the refresh grant is refused,
        // and so is the access token Claude still holds; Salomé connects again
        const refused = await refreshConnector(connector, claude)
        expect(refused.status()).toBe(400)
        expect(await oauthErrorOf(refused)).toBe('invalid_grant')
        expect((await callContactsList(connector, claude.accessToken, 3)).status()).toBe(401)
      } finally {
        await connector.dispose()
      }
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-034: an administrator running the unban action on an account that is not banned leaves its connections standing',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      adminUnbanUser,
      oauthClient,
      request,
      playwright,
      executeQuery,
    }) => {
      // GIVEN: Inès administers the contacts book; Théo, a member who has never
      // been banned, has connected Claude, whose tool call works
      const server = await startServerWithSchema(CONTACTS_BOOK, { env: { MCP_ENABLED: 'true' } })
      const ines = { email: 'ines@crm.example', password: 'Ines-Admin-2026!', name: 'Inès Morel' }
      await createAuthenticatedAdmin(ines)
      const theo = await createAuthenticatedMember({ email: 'theo@crm.example' })
      const claude = await connectClient(oauthClient, request)
      const connector = await openConnector(playwright, server.url)
      try {
        await expectToolCallServed(await callContactsList(connector, claude.accessToken, 1))
        const banned = await executeQuery('SELECT banned FROM auth.user WHERE id = $1', [
          theo.user.id,
        ])
        expect(banned.rows[0].banned, 'Théo is not banned').not.toBe(true)

        // WHEN: Inès runs the unban action on his account, which answers success
        await signIn(ines)
        await adminUnbanUser(theo.user.id)

        // THEN: lifting a ban nobody had ends nothing: Claude's tool call is
        // still served with the access token it holds, and its refresh grant
        // still yields new tokens
        await expectToolCallServed(await callContactsList(connector, claude.accessToken, 2))
        const refreshed = await refreshConnector(connector, claude)
        expect(refreshed.status(), await refreshed.text()).toBe(200)
      } finally {
        await connector.dispose()
      }
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-035: the automation unban action on an account that is not banned leaves its connections standing, as the administrator one does',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
      request,
      playwright,
      executeQuery,
    }) => {
      // GIVEN: a contacts book whose billing desk reinstates every account
      // whose subscription is renewed, banned or not, through an automation;
      // and Salomé, a member who has never been banned, who has connected Claude
      const server = await startServerWithSchema(
        {
          ...CONTACTS_BOOK,
          automations: [
            {
              name: 'subscription-renewed',
              trigger: { type: 'webhook' as const, method: 'POST' as const },
              actions: [
                {
                  name: 'unbanUser',
                  type: 'auth' as const,
                  operator: 'unbanUser' as const,
                  props: { userId: '{{trigger.data.userId}}' },
                },
              ],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      const salome = await createAuthenticatedMember({ email: 'salome@crm.example' })
      const claude = await connectClient(oauthClient, request)
      const connector = await openConnector(playwright, server.url)
      try {
        await expectToolCallServed(await callContactsList(connector, claude.accessToken, 1))

        // WHEN: her subscription is renewed and the automation runs the unban
        // action on her account
        const renewed = await connector.post('/api/automations/subscription-renewed/webhook', {
          data: { userId: salome.user.id },
        })
        expect(renewed.status(), await renewed.text()).toBe(200)
        await expect
          .poll(
            async () =>
              (await executeQuery('SELECT status FROM system.automation_runs')).rows.map(
                (row: { readonly status: string }) => row.status
              ),
            { message: 'the unban action ran to completion' }
          )
          .toEqual(['completed'])

        // THEN: lifting a ban nobody had ends nothing: Claude's tool call is
        // still served, and its refresh grant still yields new tokens
        await expectToolCallServed(await callContactsList(connector, claude.accessToken, 2))
        const refreshed = await refreshConnector(connector, claude)
        expect(refreshed.status(), await refreshed.text()).toBe(200)
      } finally {
        await connector.dispose()
      }
    }
  )

  // ── The life of a connection on the audit trail (-036 to -042), the client
  // in the tool-call ledger (-043), and the person's data rights (-044, -045).
  // DEC-1731. Each reads the trail as the administrator, through the API the
  // console's audit log page draws from.

  test(
    'APP-AI-MCP-AUTH-OAUTH-036: a person allowing a client on the consent screen writes one "connected" entry on the audit trail, acted by her, naming the client and her account, never a token',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      oauthClient,
      request,
    }) => {
      // GIVEN: Inès administers the contacts book; Claire, a member, is signed in
      await startServerWithSchema(CONTACTS_BOOK, { env: { MCP_ENABLED: 'true' } })
      const ines = { email: 'ines@crm.example', password: 'Ines-Admin-2026!', name: 'Inès Morel' }
      await createAuthenticatedAdmin(ines)
      const claire = await createAuthenticatedMember({ email: 'claire@crm.example' })

      // WHEN: Claire allows Claude on the consent screen
      const claude = await connectClient(oauthClient, request)

      // THEN: the trail holds exactly one "connected" entry, acted by Claire
      await signIn(ines)
      const grantId = await consoleGrantIdOf(request, claire.user.id)
      const connected = (await aiClientEntriesSeenBy(request)).filter(
        (entry) => entry.action === 'ai_client.connected'
      )
      expect(connected).toHaveLength(1)
      const [entry] = connected
      expect(entry!.actor).toMatchObject({ id: claire.user.id, type: 'user' })
      expect(entry!.resource).toEqual({ type: 'ai_client', id: grantId })
      expect(entry!.severity).toBe('info')
      expect(entry!.result).toBe('success')

      // AND: it names the client as the console row does, and her account by its id
      expect(entry!.metadata).toMatchObject({
        client: 'Claude',
        identifiedBy: null,
        redirectOrigin: 'http://localhost:33418',
        account: claire.user.id,
      })

      // AND: nothing in it is a credential or the client's own id
      const written = JSON.stringify(entry)
      expect(written).not.toContain(claude.accessToken)
      expect(written).not.toContain(claude.refreshToken)
      expect(written).not.toContain(claude.clientId)
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-037: a person refusing a client on the consent screen writes one "denied" entry acted by her, and no connection is listed',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      oauthClient,
      request,
    }) => {
      // GIVEN: Bastien, a member, is sent to the consent screen by a client he
      // does not recognise
      await startServerWithSchema(CONTACTS_BOOK, { env: { MCP_ENABLED: 'true' } })
      const ines = { email: 'ines@crm.example', password: 'Ines-Admin-2026!', name: 'Inès Morel' }
      await createAuthenticatedAdmin(ines)
      const bastien = await createAuthenticatedMember({ email: 'bastien@crm.example' })
      const redirectUri = 'http://localhost:33418/cb-unknown'
      const { client_id } = await oauthClient.registerClient({
        clientName: 'Invoice Helper',
        redirectUris: [redirectUri],
        applicationType: 'native',
        tokenEndpointAuthMethod: 'none',
      })
      const pkce = await generatePkcePair()
      const authorize = await request.get(
        `/api/auth/oauth2/authorize?${new URLSearchParams({
          response_type: 'code',
          client_id,
          redirect_uri: redirectUri,
          scope: 'openid offline_access',
          code_challenge: pkce.codeChallenge,
          code_challenge_method: 'S256',
          resource: await discoverMcpResourceIdentifier(request),
        }).toString()}`,
        { maxRedirects: 0 }
      )
      const consentUrl = new URL(authorize.headers()['location'] ?? '', 'http://localhost')
      expect(consentUrl.pathname, 'the client needs his consent').toBe('/oauth/consent')

      // WHEN: he clicks Deny
      const denied = await request.post('/api/auth/oauth2/consent', {
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        data: { accept: false, oauth_query: consentUrl.search.slice(1) },
      })
      expect(denied.status(), await denied.text()).toBe(200)
      const { url } = (await denied.json()) as { readonly url: string }
      expect(new URL(url).searchParams.get('error')).toBe('access_denied')

      // THEN: the trail holds one "denied" entry acted by Bastien, naming the client
      await signIn(ines)
      const entries = await aiClientEntriesSeenBy(request)
      const refusals = entries.filter((entry) => entry.action === 'ai_client.denied')
      expect(refusals).toHaveLength(1)
      expect(refusals[0]!.actor).toMatchObject({ id: bastien.user.id, type: 'user' })
      expect(refusals[0]!.resource.type).toBe('ai_client')
      expect(refusals[0]!.metadata).toMatchObject({
        client: 'Invoice Helper',
        identifiedBy: null,
        redirectOrigin: 'http://localhost:33418',
        account: bastien.user.id,
      })

      // AND: a refusal is not a connection: no "connected" entry, nothing listed
      expect(entries.filter((entry) => entry.action === 'ai_client.connected')).toHaveLength(0)
      const listed = (await (await request.get('/api/admin/mcp/clients')).json()) as {
        readonly total: number
      }
      expect(listed.total).toBe(0)
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-038: a person disconnecting a client on her connected apps page writes one "disconnected" entry acted by her with the cause "disconnected", and signing out writes none',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      oauthClient,
      request,
    }) => {
      // GIVEN: Lucas, a member, has connected Claude
      await startServerWithSchema(CONTACTS_BOOK, { env: { MCP_ENABLED: 'true' } })
      const ines = { email: 'ines@crm.example', password: 'Ines-Admin-2026!', name: 'Inès Morel' }
      await createAuthenticatedAdmin(ines)
      const lucasCredentials = { email: 'lucas@crm.example', password: 'Lucas-Member-2026!' }
      const lucas = await createAuthenticatedMember(lucasCredentials)
      await connectClient(oauthClient, request)
      await signIn(ines)
      const grantId = await consoleGrantIdOf(request, lucas.user.id)

      // WHEN: Lucas signs out everywhere, which ends no connection (ADR-029 A1.2)
      await signIn(lucasCredentials)
      expect((await request.post('/api/auth/revoke-sessions')).status()).toBe(200)

      // THEN: the trail holds no "disconnected" entry
      await signIn(ines)
      expect(
        (await aiClientEntriesSeenBy(request)).filter(
          (entry) => entry.action === 'ai_client.disconnected'
        )
      ).toHaveLength(0)

      // WHEN: Lucas disconnects Claude on his connected apps page
      await signIn(lucasCredentials)
      const { connections } = (await (await request.get('/api/account/connected-apps')).json()) as {
        readonly connections: ReadonlyArray<{ readonly id: string }>
      }
      expect(connections).toHaveLength(1)
      const ended = await request.delete(`/api/account/connected-apps/${connections[0]!.id}`)
      expect(ended.status(), await ended.text()).toBe(200)

      // THEN: one "disconnected" entry, acted by Lucas, for that grant, says why
      await signIn(ines)
      const disconnections = (await aiClientEntriesSeenBy(request)).filter(
        (entry) => entry.action === 'ai_client.disconnected'
      )
      expect(disconnections).toHaveLength(1)
      expect(disconnections[0]!.actor).toMatchObject({ id: lucas.user.id, type: 'user' })
      expect(disconnections[0]!.resource).toEqual({ type: 'ai_client', id: grantId })
      expect(disconnections[0]!.severity).toBe('warning')
      expect(disconnections[0]!.metadata).toMatchObject({
        client: 'Claude',
        account: lucas.user.id,
        cause: 'disconnected',
      })
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-039: a refresh token left behind by an ended connection, once refused, writes one "refresh refused" entry acted by the system, and neither a retry nor a made-up token writes another',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      oauthClient,
      request,
      executeQuery,
      playwright,
    }) => {
      // GIVEN: Nadia, a member, connected Claude, and an ending stopped part way:
      // her consent is gone but Claude's refresh token is still stored
      const server = await startServerWithSchema(CONTACTS_BOOK, { env: { MCP_ENABLED: 'true' } })
      const ines = { email: 'ines@crm.example', password: 'Ines-Admin-2026!', name: 'Inès Morel' }
      await createAuthenticatedAdmin(ines)
      const nadia = await createAuthenticatedMember({ email: 'nadia@crm.example' })
      const claude = await connectClient(oauthClient, request)
      await signIn(ines)
      const grantId = await consoleGrantIdOf(request, nadia.user.id)
      await executeQuery('DELETE FROM auth.oauth_consent WHERE user_id = $1', [nadia.user.id])
      const connector = await openConnector(playwright, server.url)
      try {
        // WHEN: Claude presents the refresh token it still holds
        const refused = await refreshConnector(connector, claude)
        expect(refused.status()).toBe(400)
        expect(await oauthErrorOf(refused)).toBe('invalid_grant')

        // THEN: one "refresh refused" entry, acted by the system, for her grant
        const firstRead = (await aiClientEntriesSeenBy(request)).filter(
          (entry) => entry.action === 'ai_client.refresh_refused'
        )
        expect(firstRead).toHaveLength(1)
        expect(firstRead[0]!.actor).toMatchObject({ id: null, type: 'system' })
        expect(firstRead[0]!.resource).toEqual({ type: 'ai_client', id: grantId })
        expect(firstRead[0]!.result).toBe('failure')
        expect(firstRead[0]!.metadata).toMatchObject({ client: 'Claude', account: nadia.user.id })
        expect(JSON.stringify(firstRead[0])).not.toContain(claude.refreshToken)

        // WHEN: Claude retries the same token, and a stranger posts a made-up one
        expect((await refreshConnector(connector, claude)).status()).toBe(400)
        const madeUp = await refreshConnector(connector, {
          ...claude,
          refreshToken: 'not-a-token-this-server-issued-4f1c',
        })
        expect(madeUp.status()).toBe(400)

        // THEN: the trail still holds the one entry: the refusal removed the
        // token, and nobody can write the trail with a token of their own making
        expect(
          (await aiClientEntriesSeenBy(request)).filter(
            (entry) => entry.action === 'ai_client.refresh_refused'
          )
        ).toHaveLength(1)
      } finally {
        await connector.dispose()
      }
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-040: an administrator banning an account writes one "disconnected" entry per connection it ends, acted by the administrator with the cause "ban", and none for an account that connected nothing',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      adminBanUser,
      oauthClient,
      request,
    }) => {
      // GIVEN: Marc, a member, has connected Claude; Paul, a member, connected nothing
      await startServerWithSchema(CONTACTS_BOOK, { env: { MCP_ENABLED: 'true' } })
      const ines = { email: 'ines@crm.example', password: 'Ines-Admin-2026!', name: 'Inès Morel' }
      const admin = await createAuthenticatedAdmin(ines)
      const paul = await createAuthenticatedMember({ email: 'paul@crm.example' })
      const marc = await createAuthenticatedMember({ email: 'marc@crm.example' })
      await connectClient(oauthClient, request)
      await signIn(ines)
      const grantId = await consoleGrantIdOf(request, marc.user.id)

      // WHEN: Inès bans both accounts
      await adminBanUser(marc.user.id)
      await adminBanUser(paul.user.id)

      // THEN: one "disconnected" entry, for Marc's connection, acted by Inès, cause "ban"
      const disconnections = (await aiClientEntriesSeenBy(request)).filter(
        (entry) => entry.action === 'ai_client.disconnected'
      )
      expect(disconnections).toHaveLength(1)
      expect(disconnections[0]!.actor).toMatchObject({ id: admin.user.id, type: 'user' })
      expect(disconnections[0]!.resource).toEqual({ type: 'ai_client', id: grantId })
      expect(disconnections[0]!.metadata).toMatchObject({
        client: 'Claude',
        account: marc.user.id,
        cause: 'ban',
      })

      // AND: Paul's ban, which ended no connection, wrote no AI-client entry
      expect(disconnections.some((entry) => entry.metadata?.['account'] === paul.user.id)).toBe(
        false
      )
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-041: a person resetting her password through the emailed link writes one "disconnected" entry acted by her account with the cause "password_reset"',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      oauthClient,
      request,
      mailpit,
    }) => {
      // GIVEN: Lucie, a member, has connected Claude
      await startServerWithSchema(CONTACTS_BOOK, { env: { MCP_ENABLED: 'true' } })
      const ines = { email: 'ines@crm.example', password: 'Ines-Admin-2026!', name: 'Inès Morel' }
      await createAuthenticatedAdmin(ines)
      const address = mailpit.email('lucie.audit')
      const lucie = await createAuthenticatedMember({
        email: address,
        password: 'Lucie-Before-2026!',
      })
      await connectClient(oauthClient, request)

      // WHEN: Lucie resets her password through the link the app emails her
      const asked = await request.post('/api/auth/request-password-reset', {
        data: { email: address },
      })
      expect(asked.status()).toBe(200)
      const mail = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === address && /reset/i.test(e.Subject)
      )
      const token = extractTokenFromUrl(mail.HTML, 'token')
      expect(token, 'the reset mail carries its token').not.toBeNull()
      const reset = await request.post('/api/auth/reset-password', {
        data: { token, newPassword: 'Lucie-After-2026!' },
      })
      expect(reset.status()).toBe(200)

      // THEN: one "disconnected" entry, acted by Lucie's account, cause "password_reset"
      await signIn(ines)
      const disconnections = (await aiClientEntriesSeenBy(request)).filter(
        (entry) => entry.action === 'ai_client.disconnected'
      )
      expect(disconnections).toHaveLength(1)
      expect(disconnections[0]!.actor).toMatchObject({ id: lucie.user.id, type: 'user' })
      expect(disconnections[0]!.metadata).toMatchObject({
        client: 'Claude',
        account: lucie.user.id,
        cause: 'password_reset',
      })
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-042: the automation ban action writes one "disconnected" entry per connection it ends, acted by the automation and naming it, with the cause "ban"',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      oauthClient,
      request,
    }) => {
      // GIVEN: a contacts book whose security desk bans accounts through an
      // automation, and Odile, a member, who has connected Claude
      await startServerWithSchema(
        {
          ...CONTACTS_BOOK,
          automations: [
            {
              name: 'suspend-account',
              trigger: { type: 'webhook' as const, method: 'POST' as const },
              actions: [
                {
                  name: 'banUser',
                  type: 'auth' as const,
                  operator: 'banUser' as const,
                  props: { userId: '{{trigger.data.userId}}', reason: 'Credential compromise' },
                },
              ],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      const ines = { email: 'ines@crm.example', password: 'Ines-Admin-2026!', name: 'Inès Morel' }
      await createAuthenticatedAdmin(ines)
      const odile = await createAuthenticatedMember({ email: 'odile@crm.example' })
      await connectClient(oauthClient, request)

      // WHEN: the security desk's automation bans her account
      const banned = await request.post('/api/automations/suspend-account/webhook', {
        data: { userId: odile.user.id },
      })
      expect(banned.status(), await banned.text()).toBe(200)

      // THEN: one "disconnected" entry, acted by the automation, naming it
      await signIn(ines)
      const disconnections = (await aiClientEntriesSeenBy(request)).filter(
        (entry) => entry.action === 'ai_client.disconnected'
      )
      expect(disconnections).toHaveLength(1)
      expect(disconnections[0]!.actor).toMatchObject({ id: null, type: 'automation' })
      expect(disconnections[0]!.metadata).toMatchObject({
        client: 'Claude',
        account: odile.user.id,
        cause: 'ban',
        automation: 'suspend-account',
      })
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-043: the MCP tool-call ledger names the OAuth client a call came through by its stored id, and names none for a call made with an API key',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      createApiKey,
      oauthClient,
      request,
      executeQuery,
      playwright,
    }) => {
      // GIVEN: Hugo, a member, reaches the contacts book through Claude and
      // through an API key of his own
      const server = await startServerWithSchema(CONTACTS_BOOK, { env: { MCP_ENABLED: 'true' } })
      const hugo = await createAuthenticatedMember({ email: 'hugo@crm.example' })
      const key = await createApiKey({ name: 'hugo-script' })
      const claude = await connectClient(oauthClient, request)
      const connector = await openConnector(playwright, server.url)
      try {
        // WHEN: Claude lists the contacts, then Hugo's script does
        await expectToolCallServed(await callContactsList(connector, claude.accessToken, 1))
        const params = { name: 'crm_contacts_list', arguments: {} }
        const scripted = await connector.post('/mcp', {
          headers: buildMcpRequestHeaders('tools/call', params, asApiKey(key.key)),
          data: buildMcpRequestBody(2, 'tools/call', params),
        })
        await expectToolCallServed(scripted)

        // THEN: both calls are Hugo's in the ledger, and only Claude's names a client
        const clientRow = await executeQuery(
          'SELECT id FROM auth.oauth_client WHERE client_id = $1',
          [claude.clientId]
        )
        const ledger = await executeQuery(
          `SELECT oauth_client_id FROM system.ai_tool_calls
            WHERE caller_id = $1 AND tool_name = 'crm_contacts_list'
            ORDER BY created_at`,
          [hugo.user.id]
        )
        expect(
          ledger.rows.map((row: { readonly oauth_client_id: string | null }) => row.oauth_client_id)
        ).toEqual([clientRow.rows[0].id, null])
      } finally {
        await connector.dispose()
      }
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-044: a person with a live connector finds it in her data export, named as her connected apps page names it and with the access it holds, with no token or client id, and her act of connecting it among her audited acts',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, oauthClient, request }) => {
      // GIVEN: Jeanne, a member, has connected Claude
      await startServerWithSchema(CONTACTS_BOOK, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedMember({ email: 'jeanne@crm.example' })
      const claude = await connectClient(oauthClient, request)
      const page = (await (await request.get('/api/account/connected-apps')).json()) as {
        readonly connections: ReadonlyArray<{
          readonly connectedAt: string
          readonly access: string
        }>
      }
      // a member who may only list through the AI tools connects read only
      expect(page.connections[0]!.access).toBe('read')

      // WHEN: she downloads her data
      const response = await request.get('/api/account/export')
      expect(response.status()).toBe(200)
      const body = (await response.json()) as {
        readonly connectedApps?: ReadonlyArray<Record<string, unknown>>
        readonly auditTrail?: ReadonlyArray<{
          readonly action: string
          readonly resourceType: string
        }>
      }

      // THEN: the export lists the connection with the page's client fields
      // and the access the page shows
      expect(body.connectedApps).toHaveLength(1)
      expect(body.connectedApps![0]).toMatchObject({
        name: 'Claude',
        identifiedBy: null,
        redirectOrigin: 'http://localhost:33418',
        connectedAt: page.connections[0]!.connectedAt,
        access: page.connections[0]!.access,
      })
      expect(Object.keys(body.connectedApps![0]!).sort()).toEqual([
        'access',
        'connectedAt',
        'identifiedBy',
        'lastActiveAt',
        'name',
        'redirectOrigin',
      ])

      // AND: nothing in the export is a credential or the client's id
      const written = JSON.stringify(body)
      expect(written).not.toContain(claude.accessToken)
      expect(written).not.toContain(claude.refreshToken)
      expect(written).not.toContain(claude.clientId)

      // AND: her act of connecting it is among the acts the export lists
      expect(body.auditTrail).toContainEqual(
        expect.objectContaining({ action: 'ai_client.connected', resourceType: 'ai_client' })
      )
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-045: erasing an account that holds a live connection keeps the trail entries about it, with no address or name of hers and her id gone from the actor',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      oauthClient,
      request,
      executeQuery,
    }) => {
      // GIVEN: Sofia Renard, a member, has connected Claude, and the trail shows
      // her as the one who connected it (the positive control)
      await startServerWithSchema(CONTACTS_BOOK, { env: { MCP_ENABLED: 'true' } })
      const ines = { email: 'ines@crm.example', password: 'Ines-Admin-2026!', name: 'Inès Morel' }
      await createAuthenticatedAdmin(ines)
      const sofiaCredentials = {
        email: 'sofia.renard@crm.example',
        password: 'Sofia-Member-2026!',
        name: 'Sofia Renard',
      }
      const sofia = await createAuthenticatedMember(sofiaCredentials)
      await connectClient(oauthClient, request)
      await signIn(ines)
      const before = (await aiClientEntriesSeenBy(request)).filter(
        (entry) => entry.action === 'ai_client.connected'
      )
      expect(before).toHaveLength(1)
      expect(before[0]!.actor).toMatchObject({ id: sofia.user.id, email: sofiaCredentials.email })

      // WHEN: she asks for her account to be erased, and the erasure runs
      await signIn(sofiaCredentials)
      const scheduled = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(scheduled.status()).toBe(202)
      await executeQuery(
        `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
        [sofia.user.id]
      )
      const purged = await request.post('/api/account/purge-due', {
        headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
      })
      expect(purged.status()).toBe(200)

      // THEN: the entry about her connection stands: the operator's record of
      // what happened outlives her account
      await signIn(ines)
      const after = await aiClientEntriesSeenBy(request)
      const connected = after.filter((entry) => entry.action === 'ai_client.connected')
      expect(connected).toHaveLength(1)
      expect(connected[0]!.resource.id).toBe(before[0]!.resource.id)

      // AND: it keeps nothing of hers but ids that now resolve to no one
      expect(connected[0]!.actor.id).toBeNull()
      expect(connected[0]!.actor.email).toBeUndefined()
      const written = JSON.stringify(after)
      expect(written).not.toContain(sofiaCredentials.email)
      expect(written).not.toContain(sofiaCredentials.name)
    }
  )

  // DEC-1731: the two invitation roads that end a person's connections.
  test(
    'APP-AI-MCP-AUTH-OAUTH-046: revoking an invitation whose account got in another way and connected a client writes one "disconnected" entry per connection the revoke ends, acted by the administrator with the cause "invitation_revoked"',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      signIn,
      oauthClient,
      request,
      mailpit,
      executeQuery,
    }) => {
      // GIVEN: Inès invited Noé as a member; before accepting, Noé got in by a
      // mailed sign-in link and connected Claude
      await startServerWithSchema(CONTACTS_BOOK_WITH_MAILED_LINK, {
        env: { MCP_ENABLED: 'true' },
      })
      const ines = { email: 'ines@crm.example', password: 'Ines-Admin-2026!', name: 'Inès Morel' }
      const admin = await createAuthenticatedAdmin(ines)
      const noeAddress = mailpit.email('noe.invited')
      const noe = await inviteAndSlipIn(request, mailpit, executeQuery, noeAddress)
      await connectClient(oauthClient, request)
      await signIn(ines)
      const grantId = await consoleGrantIdOf(request, noe.userId)

      // WHEN: Inès revokes the invitation, which bans the account and ends its connection
      const revoked = await request.delete(
        `/api/admin/invitations/${await invitationIdFor(request, noeAddress)}`
      )
      expect(revoked.status(), await revoked.text()).toBe(200)

      // THEN: one "disconnected" entry for Noé's connection, acted by Inès,
      // saying the revoke ended it
      const disconnections = (await aiClientEntriesSeenBy(request)).filter(
        (entry) => entry.action === 'ai_client.disconnected'
      )
      expect(disconnections).toHaveLength(1)
      expect(disconnections[0]!.actor).toMatchObject({ id: admin.user.id, type: 'user' })
      expect(disconnections[0]!.resource).toEqual({ type: 'ai_client', id: grantId })
      expect(disconnections[0]!.severity).toBe('warning')
      expect(disconnections[0]!.metadata).toMatchObject({
        client: 'Claude',
        account: noe.userId,
        cause: 'invitation_revoked',
      })
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-047: declining an invitation whose account holds a connection and is banned by the decline writes one "disconnected" entry per connection the decline ends, acted by that account with the cause "invitation_declined"',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      signIn,
      oauthClient,
      request,
      mailpit,
      executeQuery,
    }) => {
      // GIVEN: Noé, invited as a member, got in by a mailed sign-in link and connected Claude;
      // since then his only way in is gone (his address is no longer confirmed), and his
      // invitation is a row that does not say whether it created the account, so declining it
      // bans the account rather than erasing it
      await startServerWithSchema(CONTACTS_BOOK_WITH_MAILED_LINK, {
        env: { MCP_ENABLED: 'true' },
      })
      const ines = { email: 'ines@crm.example', password: 'Ines-Admin-2026!', name: 'Inès Morel' }
      await createAuthenticatedAdmin(ines)
      const noeAddress = mailpit.email('noe.declining')
      const noe = await inviteAndSlipIn(request, mailpit, executeQuery, noeAddress)
      await connectClient(oauthClient, request)
      await executeQuery(`UPDATE auth."user" SET email_verified = false WHERE id = $1`, [
        noe.userId,
      ])
      await executeQuery(`UPDATE auth.verification SET value = $1 WHERE identifier = $2`, [
        noe.userId,
        `invitation:${noe.invitationToken}`,
      ])
      await signIn(ines)
      const grantId = await consoleGrantIdOf(request, noe.userId)

      // WHEN: the invitation is declined from its link
      const declined = await request.post('/api/auth/decline-invitation', {
        data: { token: noe.invitationToken },
      })
      expect(declined.status(), await declined.text()).toBe(200)

      // THEN: the decline banned the account (the positive control)
      const users = (await (
        await request.get('/api/auth/admin/list-users', { params: { limit: '100' } })
      ).json()) as {
        readonly users: ReadonlyArray<{ readonly id: string; readonly banned?: boolean | null }>
      }
      expect(users.users.find((user) => user.id === noe.userId)?.banned).toBe(true)

      // AND: one "disconnected" entry for his connection, acted by his account
      // (the one the link was for), saying the decline ended it
      const disconnections = (await aiClientEntriesSeenBy(request)).filter(
        (entry) => entry.action === 'ai_client.disconnected'
      )
      expect(disconnections).toHaveLength(1)
      expect(disconnections[0]!.actor).toMatchObject({ id: noe.userId, type: 'user' })
      expect(disconnections[0]!.resource).toEqual({ type: 'ai_client', id: grantId })
      expect(disconnections[0]!.metadata).toMatchObject({
        client: 'Claude',
        account: noe.userId,
        cause: 'invitation_declined',
      })
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-048: a person changing a connected client\'s access on her connected apps page writes one "access changed" entry acted by her with the new and the previous access, a change to the same access writes none, and the "connected" entry says what access the Allow gave',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      oauthClient,
      request,
    }) => {
      // GIVEN: Inès administers the contacts book; Nadia, a member who may only
      // list through the AI tools, has connected Claude, which the Allow
      // recorded read only
      await startServerWithSchema(CONTACTS_BOOK, { env: { MCP_ENABLED: 'true' } })
      const ines = { email: 'ines@crm.example', password: 'Ines-Admin-2026!', name: 'Inès Morel' }
      await createAuthenticatedAdmin(ines)
      const nadiaCredentials = { email: 'nadia@crm.example', password: 'Nadia-Member-2026!' }
      const nadia = await createAuthenticatedMember(nadiaCredentials)
      await connectClient(oauthClient, request)
      const { connections } = (await (await request.get('/api/account/connected-apps')).json()) as {
        readonly connections: ReadonlyArray<{ readonly id: string; readonly access: string }>
      }
      expect(connections[0]!.access).toBe('read')

      // WHEN: she widens Claude to read and change, then sets it to read and
      // change again, which changes nothing
      const widened = await request.patch(`/api/account/connected-apps/${connections[0]!.id}`, {
        data: { access: 'full' },
      })
      expect(widened.status(), await widened.text()).toBe(200)
      const repeated = await request.patch(`/api/account/connected-apps/${connections[0]!.id}`, {
        data: { access: 'full' },
      })
      expect(repeated.status(), await repeated.text()).toBe(200)

      // THEN: the trail holds one "access changed" entry, acted by Nadia, for
      // her connection, with the access from now on and the access before
      await signIn(ines)
      const grantId = await consoleGrantIdOf(request, nadia.user.id)
      const entries = await aiClientEntriesSeenBy(request)
      const changes = entries.filter((entry) => entry.action === 'ai_client.access_changed')
      expect(changes).toHaveLength(1)
      expect(changes[0]!.actor).toMatchObject({ id: nadia.user.id, type: 'user' })
      expect(changes[0]!.resource).toEqual({ type: 'ai_client', id: grantId })
      expect(changes[0]!.severity).toBe('info')
      expect(changes[0]!.result).toBe('success')
      expect(changes[0]!.metadata).toMatchObject({
        client: 'Claude',
        account: nadia.user.id,
        access: 'full',
        previousAccess: 'read',
      })

      // AND: the "connected" entry says the Allow gave read only
      const connected = entries.filter((entry) => entry.action === 'ai_client.connected')
      expect(connected).toHaveLength(1)
      expect(connected[0]!.metadata).toMatchObject({ client: 'Claude', access: 'read' })
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-049: an app answering on several hostnames describes one OAuth identity on all of them, the one BASE_URL gives; after BASE_URL moves to a new domain, a token issued under the old one is refused 401 with a challenge naming the new address',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, playwright, executeQuery }) => {
      // GIVEN: an app whose public address is https://crm.example.com, also
      // reached as www.crm.example.com and on its hosting platform's own name
      const server = await startServerWithSchema(CRM_WITH_PAYROLL, {
        env: { MCP_ENABLED: 'true', BASE_URL: PUBLIC_BASE_URL },
      })
      const otherHosts = ['www.crm.example.com', 'crm-4821.osc-fr1.scalingo.io']

      for (const host of otherHosts) {
        // WHEN: a client reads the discovery documents addressed to that host
        const resource = await getAddressedTo(
          server.url,
          '/.well-known/oauth-protected-resource/mcp',
          host
        )
        const authorization = await getAddressedTo(
          server.url,
          '/.well-known/oauth-authorization-server/api/auth',
          host
        )

        // THEN: both name the one identity BASE_URL gives, never the host asked
        expect(resource.status, host).toBe(200)
        expect(JSON.parse(resource.body), host).toMatchObject({
          resource: `${PUBLIC_BASE_URL}/mcp`,
          authorization_servers: [`${PUBLIC_BASE_URL}/api/auth`],
        })
        expect(authorization.status, host).toBe(200)
        expect(JSON.parse(authorization.body), host).toMatchObject({
          issuer: `${PUBLIC_BASE_URL}/api/auth`,
        })

        // AND: a call with no token is challenged towards BASE_URL's document
        const challenged = await listToolsBehindProxy(server.url, host)
        expect(challenged.status, host).toBe(401)
        expect(challenged.headers['www-authenticate'] ?? '', host).toContain(
          `resource_metadata="${PUBLIC_BASE_URL}/.well-known/oauth-protected-resource`
        )
      }

      // GIVEN: Claire connected a client while the app lived at https://crm.example.com
      const oldToken = await mintTokenBehindHttpsBaseUrl(playwright, server.url, (userId) =>
        executeQuery("UPDATE auth.user SET role = 'admin' WHERE id = $1", [userId])
      )
      expect((await listToolsBehindProxy(server.url, 'crm.example.com', oldToken)).status).toBe(200)

      // WHEN: the operator renames the domain and restarts on the same database
      const renamed = 'https://crm.example.org'
      const after = await startServerWithSchema(CRM_WITH_PAYROLL, {
        env: { MCP_ENABLED: 'true', BASE_URL: renamed },
      })

      // THEN: the old token is refused on the new name and the old one alike,
      // with a challenge pointing at the new address's document
      for (const host of ['crm.example.org', 'crm.example.com']) {
        const refused = await listToolsBehindProxy(after.url, host, oldToken)
        expect(refused.status, host).toBe(401)
        expect(refused.headers['www-authenticate'] ?? '', host).toContain(
          `resource_metadata="${renamed}/.well-known/oauth-protected-resource`
        )
      }

      // AND: the new address's document names the new resource, so a connector
      // added again with the new address signs in and connects
      const renamedResource = await getAddressedTo(
        after.url,
        '/.well-known/oauth-protected-resource/mcp',
        'crm.example.org'
      )
      expect(JSON.parse(renamedResource.body)).toMatchObject({ resource: `${renamed}/mcp` })
    }
  )

  test(
    'APP-AI-MCP-AUTH-OAUTH-050: an app on a public https address answers every discovery value Claude’s connector directory reads: the 401 challenge, the resource equal to its MCP address, its issuer first, metadata-document clients, public clients, S256 and offline access',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: an app deployed at its public https address with MCP on
      const server = await startServerWithSchema(
        { name: 'crm', auth: MCP_AUTH },
        { env: { MCP_ENABLED: 'true', BASE_URL: PUBLIC_BASE_URL } }
      )
      const publicHost = new URL(PUBLIC_BASE_URL).host

      // WHEN: Claude calls /mcp with no token
      const challenged = await listToolsBehindProxy(server.url, publicHost)

      // THEN: the answer is 401, never 200, with the resource_metadata pointer
      expect(challenged.status).toBe(401)
      expect(challenged.headers['www-authenticate'] ?? '').toContain(
        `resource_metadata="${PUBLIC_BASE_URL}/.well-known/oauth-protected-resource`
      )

      // AND: the protected-resource document names exactly the address a person
      // types in Claude, and the issuer first
      const resource = JSON.parse(
        (await getAddressedTo(server.url, '/.well-known/oauth-protected-resource/mcp', publicHost))
          .body
      ) as { readonly resource?: string; readonly authorization_servers?: readonly string[] }
      expect(resource.resource).toBe(`${PUBLIC_BASE_URL}/mcp`)
      expect(resource.authorization_servers?.[0]).toBe(`${PUBLIC_BASE_URL}/api/auth`)

      // AND: the authorization-server metadata lets Claude identify itself by its
      // metadata document as a public client, with S256 and a refresh token
      const metadata = JSON.parse(
        (
          await getAddressedTo(
            server.url,
            '/.well-known/oauth-authorization-server/api/auth',
            publicHost
          )
        ).body
      ) as Readonly<Record<string, unknown>>
      expect(metadata['client_id_metadata_document_supported']).toBe(true)
      expect(metadata['token_endpoint_auth_methods_supported']).toContain('none')
      expect(metadata['code_challenge_methods_supported']).toEqual(['S256'])
      expect(metadata['scopes_supported']).toContain('offline_access')
      expect(metadata['grant_types_supported']).toContain('refresh_token')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-AUTH-OAUTH-REGRESSION: oauth2-strategy authentication end-to-end',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createApiKey,
      signIn,
      oauthClient,
      mcpClient,
      request,
      executeQuery,
      playwright,
      serverOutput,
      adminSetRole,
      adminBanUser,
      adminUnbanUser,
      mailpit,
    }) => {
      // SHARED SETUP: oauth2-mode CRM with email-password auth and a contacts
      // table exposing list+delete tools. Steps -001..-007, -009, -010, -016,
      // -021 to -035, -036 to -045 and -048 reuse this server (API keys are on for -010 and -043). -046 and
      // -047 boot the contacts book with a mailed sign-in link. Steps -011 to -015, -017 and
      // -012 boot with other BASE_URL or bind settings, -018 boots a table a
      // member may write, -020 boots an office app with a group-only table,
      // -049 and -050 reuse the https server, then -049 reboots it under a renamed
      // BASE_URL, -019 boots MCP under MCP_MOUNT_PATH, and step -008
      // boots its own server without app.auth (asserts startup rejection).
      // (admin / member / viewer are built-in `BUILT_IN_ROLES`; declaring them
      // under `auth.roles` triggers a "Custom role names cannot conflict"
      // schema error. The plain emailAndPassword strategy is enough — the
      // built-in admin role flows through `createAuthenticatedAdmin` and is
      // resolved at the OAuth bearer-validation step in `mcp-auth.ts`.)
      const sharedServer = await startServerWithSchema(
        {
          name: 'crm',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            apiKeys: true,
            // Offered, never required: only -031's person turns it on.
            twoFactor: { issuer: 'CRM' },
          },
          tables: [
            {
              name: 'contacts',
              fields: [{ name: 'email', type: 'email' }],
            },
            // -025's and -027's administrator probe (DEC-1734)
            PAYROLL_TABLE,
          ],
          // -030's and -033's security desk bans and reinstates accounts through automations.
          automations: [
            {
              name: 'suspend-account',
              trigger: { type: 'webhook' as const, method: 'POST' as const },
              actions: [
                {
                  name: 'banUser',
                  type: 'auth' as const,
                  operator: 'banUser' as const,
                  props: { userId: '{{trigger.data.userId}}', reason: 'Credential compromise' },
                },
              ],
            },
            {
              name: 'reinstate-account',
              trigger: { type: 'webhook' as const, method: 'POST' as const },
              actions: [
                {
                  name: 'unbanUser',
                  type: 'auth' as const,
                  operator: 'unbanUser' as const,
                  props: { userId: '{{trigger.data.userId}}' },
                },
              ],
            },
          ],
        },
        // A one-second sign-in window: the steps sign more than twenty people
        // in, often several a second, and the rate limit on sign-in is not what
        // this regression walks.
        { env: { MCP_ENABLED: 'true', MCP_AUTH_STRATEGY: 'oauth2' }, rateLimitWindowSeconds: 1 }
      )

      await test.step('APP-AI-MCP-AUTH-OAUTH-001: when app.auth is configured the default auth strategy is oauth2', async () => {
        // The shared SETUP boots oauth2-mode explicitly (MCP_AUTH_STRATEGY=oauth2),
        // which yields the same WWW-Authenticate shape the @spec test asserts on
        // when MCP_AUTH_STRATEGY is unset (the strategy auto-resolves to oauth2
        // whenever app.auth is present — see EffectiveMcpConfig in mcp-routes.ts).
        // Restarting the server here would orphan the contacts table the later
        // steps depend on: a restart with another config keeps the database but
        // not the tables that config leaves out.
        // WHEN: A client posts to /mcp with no token
        const response = await request.post('/mcp', {
          headers: buildMcpRequestHeaders('server/discover', {}),
          data: buildMcpRequestBody(1, 'server/discover', {}),
        })
        // THEN: 401 with WWW-Authenticate (oauth2 default)
        expect(response.status()).toBe(401)
        const wwwAuth = response.headers()['www-authenticate']
        expect(wwwAuth).toBeDefined()
        expect(wwwAuth?.toLowerCase()).toContain('bearer')
      })

      await test.step('APP-AI-MCP-AUTH-OAUTH-002: missing auth returns 401 with RFC 9728 WWW-Authenticate header', async () => {
        // WHEN: Unauthenticated request to the shared oauth2 server
        const response = await request.post('/mcp', {
          headers: buildMcpRequestHeaders('server/discover', {}),
          data: buildMcpRequestBody(1, 'server/discover', {}),
        })
        // THEN: The challenge carries the RFC 9728 §5.1 `resource_metadata`
        // pointer at the RFC-defined path — the first hop of the discovery
        // chain, with the second asserted in the next step.
        expect(response.status()).toBe(401)
        const wwwAuth = response.headers()['www-authenticate']
        expect(wwwAuth).toBeDefined()
        expect(wwwAuth).toContain('resource_metadata')
        expect(wwwAuth).toContain('/.well-known/oauth-protected-resource')
      })

      await test.step('APP-AI-MCP-AUTH-OAUTH-003: WWW-Authenticate points to /.well-known/oauth-protected-resource', async () => {
        // WHEN: Probing the WWW-Authenticate hint URL
        const response = await request.post('/mcp', {
          headers: buildMcpRequestHeaders('server/discover', {}),
          data: buildMcpRequestBody(2, 'server/discover', {}),
        })
        const wwwAuth = response.headers()['www-authenticate'] ?? ''
        expect(wwwAuth).toContain('/.well-known/oauth-protected-resource')

        // THEN: That URL serves RFC 9728 §3 metadata
        const meta = await request.get('/.well-known/oauth-protected-resource')
        expect(meta.status()).toBe(200)
        const body = (await meta.json()) as {
          resource?: string
          authorization_servers?: string[]
          bearer_methods_supported?: string[]
        }
        expect(body.resource).toBeDefined()
        expect(body.authorization_servers?.length).toBeGreaterThan(0)
        expect(body.bearer_methods_supported).toContain('header')
      })

      await test.step('APP-AI-MCP-AUTH-OAUTH-004: /.well-known/oauth-authorization-server returns RFC 8414 metadata (plugin endpoint)', async () => {
        // WHEN: An MCP client follows the `authorization_servers` entry it read
        // out of the protected-resource document in the previous step
        const response = await request.get('/.well-known/oauth-authorization-server')
        // THEN: 200 with required RFC 8414 fields and PKCE-S256 advertised
        expect(response.status()).toBe(200)
        const metadata = (await response.json()) as {
          authorization_endpoint?: string
          token_endpoint?: string
          registration_endpoint?: string
          code_challenge_methods_supported?: string[]
        }
        expect(metadata.authorization_endpoint).toBeDefined()
        expect(metadata.token_endpoint).toBeDefined()
        expect(metadata.registration_endpoint).toBeDefined()
        expect(metadata.code_challenge_methods_supported).toContain('S256')
      })

      await test.step('APP-AI-MCP-AUTH-OAUTH-005: a valid OAuth access token is accepted on /mcp', async () => {
        // GIVEN: Authenticated user with a registered OAuth client
        await createAuthenticatedAdmin({
          email: 'oauth-user@example.com',
          password: 'SuperSecret123!',
          name: 'OAuth User',
        })
        const redirectUri = 'http://localhost:33418/callback'
        const { client_id } = await oauthClient.registerClient({
          clientName: 'mcp-test-client',
          redirectUris: [redirectUri],
          applicationType: 'native',
          tokenEndpointAuthMethod: 'none',
        })
        const pkce = await generatePkcePair()
        const mcpResource = await discoverMcpResourceIdentifier(request)
        const { code } = await oauthClient.getAuthorizationCodeWithPkce({
          clientId: client_id,
          redirectUri,
          scope: 'openid',
          codeChallenge: pkce.codeChallenge,
          codeChallengeMethod: 'S256',
          resource: mcpResource,
        })
        const tokens = await oauthClient.exchangeCode({
          clientId: client_id,
          code,
          redirectUri,
          codeVerifier: pkce.codeVerifier,
          resource: mcpResource,
        })
        // WHEN: The plugin-issued access_token is used as the MCP bearer
        await mcpClient.connect('http', tokens.access_token)
        const discovered = await mcpClient.discover()
        // THEN: The MCP route accepts it and serves the advertisement
        expect(discovered.supportedVersions).toEqual(['2026-07-28'])
      })

      await test.step('APP-AI-MCP-AUTH-OAUTH-006: connecting role inherits auth.user.role', async () => {
        // GIVEN: An admin user authenticates and gets an OAuth token
        await createAuthenticatedAdmin({
          email: 'admin-role@example.com',
          password: 'SuperSecret123!',
          name: 'Admin Role User',
        })
        const redirectUri = 'http://localhost:33418/cb-admin'
        const { client_id } = await oauthClient.registerClient({
          clientName: 'admin-mcp',
          redirectUris: [redirectUri],
          applicationType: 'native',
          tokenEndpointAuthMethod: 'none',
        })
        const pkce = await generatePkcePair()
        const mcpResource = await discoverMcpResourceIdentifier(request)
        const { code } = await oauthClient.getAuthorizationCodeWithPkce({
          clientId: client_id,
          redirectUri,
          scope: 'openid',
          codeChallenge: pkce.codeChallenge,
          codeChallengeMethod: 'S256',
          resource: mcpResource,
        })
        const tokens = await oauthClient.exchangeCode({
          clientId: client_id,
          code,
          redirectUri,
          codeVerifier: pkce.codeVerifier,
          resource: mcpResource,
        })
        // WHEN: The admin-OAuth client lists tools
        await mcpClient.connect('http', tokens.access_token)
        const { tools } = await mcpClient.listTools()
        // THEN: The admin-only delete tool is visible (proves role inheritance)
        expect(mcpClient.findTool(tools, 'crm_contacts_delete')).toBeDefined()
      })

      await test.step('APP-AI-MCP-AUTH-OAUTH-007: an expired or revoked token is rejected with 401', async () => {
        // WHEN: A bogus token is used as bearer (introspect → active=false)
        const expiredToken = `expired_${randomOpaqueToken()}`
        const response = await request.post('/mcp', {
          headers: buildMcpRequestHeaders('server/discover', {}, expiredToken),
          data: buildMcpRequestBody(1, 'server/discover', {}),
        })
        // THEN: 401
        expect(response.status()).toBe(401)
      })

      // Before -008, which replaces the server with a failed boot: this step needs
      // the shared oauth2 server still running.
      await test.step('APP-AI-MCP-AUTH-OAUTH-009: a token whose subject is not a user is refused, not defaulted to a role', async () => {
        // A `client_credentials` grant has no user behind it, so the provider
        // sets the token's `sub` to the CLIENT id -- a value naming no row in
        // `auth.user`.
        await createAuthenticatedAdmin({
          email: 'cc-admin@example.com',
          password: 'SuperSecret123!',
          name: 'CC Admin',
        })
        const mcpResource = await discoverMcpResourceIdentifier(request)
        const { client_id, client_secret } = await oauthClient.registerClient({
          clientName: 'machine-client',
          redirectUris: ['http://localhost:33418/cb-cc'],
          applicationType: 'native',
          tokenEndpointAuthMethod: 'client_secret_post',
          grantTypes: ['client_credentials'],
        })
        // Authorised directly: the point under test is the SHAPE of the resulting
        // token, not how the client came to be allowed the grant.
        await executeQuery(
          `UPDATE auth.oauth_client
           SET client_credentials_scopes = ARRAY['profile']
           WHERE client_id = '${client_id}'`
        )

        const tokenResponse = await request.post('/api/auth/oauth2/token', {
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          data: new URLSearchParams({
            grant_type: 'client_credentials',
            client_id,
            client_secret: client_secret ?? '',
            resource: mcpResource,
          }).toString(),
        })
        // Positive control: the authorization server really does mint this token,
        // so the 401 below is the role bridge refusing and not a failed grant.
        expect(tokenResponse.status(), await tokenResponse.text()).toBe(200)
        const { access_token } = (await tokenResponse.json()) as { access_token: string }

        const mcpResponse = await request.post('/mcp', {
          headers: buildMcpRequestHeaders('server/discover', {}, access_token),
          data: buildMcpRequestBody(1, 'server/discover', {}),
        })

        // The token verifies and introspects as ACTIVE -- genuine, unexpired, unrevoked -- so
        // nothing upstream of Sovrium refuses it. The role bridge does, because it cannot resolve
        // the subject to a user. `member` is the fallback for a user whose role string is merely
        // unrecognised, never for a machine credential.
        expect(mcpResponse.status()).toBe(401)
      })

      await test.step('APP-AI-MCP-AUTH-OAUTH-010: a banned account OAuth token is refused 401 on its next call while the ban stands, as the same account API key is, and works again once the ban is lifted', async () => {
        // GIVEN: Marc, a member, holding an API key and an OAuth token that both work
        const marc = await createAuthenticatedMember({ email: 'marc@crm.example' })
        const key = await createApiKey({ name: 'mcp-marc' })
        const token = await acquireMcpAccessToken(oauthClient, request)
        const probe = (id: number, credential: string | ReturnType<typeof asApiKey>) =>
          request.post('/mcp', {
            headers: buildMcpRequestHeaders('server/discover', {}, credential),
            data: buildMcpRequestBody(id, 'server/discover', {}),
          })
        expect((await probe(1, token)).status()).toBe(200)
        expect((await probe(2, asApiKey(key.key))).status()).toBe(200)

        // WHEN: his account is banned, and the ban leaves his sessions in place
        await executeQuery('UPDATE auth.user SET banned = true WHERE id = $1', [marc.user.id])

        // THEN: both credentials are refused, the token with the no-token challenge
        expect((await probe(3, asApiKey(key.key))).status()).toBe(401)
        const banned = await probe(4, token)
        expect(banned.status()).toBe(401)
        expect(banned.headers()['www-authenticate'] ?? '').toContain('resource_metadata')

        // WHEN/THEN: the ban is lifted, and the same token works again
        await executeQuery('UPDATE auth.user SET banned = false WHERE id = $1', [marc.user.id])
        expect((await probe(5, token)).status()).toBe(200)
      })

      await test.step('APP-AI-MCP-AUTH-OAUTH-016: a DPoP-bound OAuth token is accepted on /mcp with a valid proof, and refused 401 with error="invalid_dpop_proof" when the proof is signed by another key or names another address', async () => {
        // GIVEN: Ines, a member, whose client holds a token bound to its own DPoP key
        await createAuthenticatedMember({ email: 'ines@crm.example' })
        const clientKey = await newDpopKey()
        const token = await acquireMcpAccessToken(oauthClient, request, clientKey)
        const mcpUrl = new URL('/mcp', sharedServer.url).href
        const listTools = (id: number, proof: string) =>
          request.post('/mcp', {
            headers: {
              ...buildMcpRequestHeaders('tools/list', {}),
              Authorization: `DPoP ${token}`,
              DPoP: proof,
            },
            data: buildMcpRequestBody(id, 'tools/list', {}),
          })

        // WHEN/THEN: a proof for this call, signed by her key, is answered
        const accepted = await listTools(1, await dpopProof(clientKey, mcpUrl, token))
        expect(accepted.status(), await accepted.text()).toBe(200)

        // WHEN/THEN: a proof signed by another key, or naming another address, is refused
        const wrongKey = await listTools(2, await dpopProof(await newDpopKey(), mcpUrl, token))
        expect(wrongKey.status()).toBe(401)
        expect(wrongKey.headers()['www-authenticate'] ?? '').toContain('error="invalid_dpop_proof"')
        const wrongAddress = await listTools(
          3,
          await dpopProof(clientKey, 'https://elsewhere.example/mcp', token)
        )
        expect(wrongAddress.status()).toBe(401)
        expect(wrongAddress.headers()['www-authenticate'] ?? '').toContain(
          'error="invalid_dpop_proof"'
        )
      })

      // What ends a connection, on the same server: each step connects a
      // client for a person of its own, as Claude does, and reads its refresh
      // grant and its unexpired access token from a context with no cookie.
      const connector = await openConnector(playwright, sharedServer.url)
      try {
        await test.step('APP-AI-MCP-AUTH-OAUTH-021: signing out of the app does not disconnect a connector: the access token of the ended session is refused, but the refresh grant yields a new one and a tool call with it succeeds', async () => {
          // GIVEN: Claire has connected Claude, whose tool call works
          await createAuthenticatedMember({ email: 'claire.lifetime@crm.example' })
          const claude = await connectClient(oauthClient, request)
          await expectToolCallServed(await callContactsList(connector, claude.accessToken, 1))

          // WHEN: she signs out on every device
          expect((await request.post('/api/auth/revoke-sessions')).status()).toBe(200)

          // THEN: the session's access token is refused, and the refresh grant
          // yields a new one whose tool call succeeds
          expect((await callContactsList(connector, claude.accessToken, 2)).status()).toBe(401)
          const refreshed = await refreshConnector(connector, claude)
          expect(refreshed.status(), await refreshed.text()).toBe(200)
          const { access_token: newToken } = (await refreshed.json()) as {
            readonly access_token: string
          }
          await expectToolCallServed(await callContactsList(connector, newToken, 3))
        })

        await test.step('APP-AI-MCP-AUTH-OAUTH-027: an administrator with a passkey and no password keeps a working connector after all her sessions have ended: the refresh grant yields a token that lists her administrator tools', async () => {
          // GIVEN: Hélène, an administrator, has connected Claude
          const helene = await createAuthenticatedAdmin({
            email: 'helene.lifetime@crm.example',
            password: 'Helene-Admin-2026!',
            name: 'Hélène Dubois',
          })
          const claude = await connectClient(oauthClient, request)
          expect((await toolsListedFor(connector, claude.accessToken, 1)).names).toContain(
            ADMIN_PROBE_TOOL
          )

          // WHEN: she holds no password and every session of hers ends
          await executeQuery(
            "DELETE FROM auth.account WHERE user_id = $1 AND provider_id = 'credential'",
            [helene.user.id]
          )
          await executeQuery('DELETE FROM auth.session WHERE user_id = $1', [helene.user.id])

          // THEN: the session's token is refused, and the refresh grant yields
          // one that lists her administrator tools, with no session at all
          expect((await toolsListedFor(connector, claude.accessToken, 2)).status).toBe(401)
          const refreshed = await refreshConnector(connector, claude)
          expect(refreshed.status(), await refreshed.text()).toBe(200)
          const { access_token: newToken } = (await refreshed.json()) as {
            readonly access_token: string
          }
          expect((await toolsListedFor(connector, newToken, 3)).names).toContain(ADMIN_PROBE_TOOL)
        })

        await test.step('APP-AI-MCP-AUTH-OAUTH-025: a person whose role changes is served the new role tools on the connector next call, without reconnecting, and never the old role tools again', async () => {
          // GIVEN: Paul, an administrator, has connected Claude
          const paul = await createAuthenticatedAdmin({
            email: 'paul.lifetime@crm.example',
            password: 'Paul-Admin-2026!',
            name: 'Paul Girard',
          })
          const claude = await connectClient(oauthClient, request)
          expect((await toolsListedFor(connector, claude.accessToken, 1)).names).toContain(
            ADMIN_PROBE_TOOL
          )

          // WHEN: another administrator makes him a member
          const nadia = { email: 'nadia.lifetime@crm.example', password: 'Nadia-Admin-2026!' }
          await createAuthenticatedAdmin({ ...nadia, name: 'Nadia Benali' })
          await signIn(nadia)
          await adminSetRole(paul.user.id, 'member')

          // THEN: the connector is never served the administrator's tools again,
          // and its refresh grant yields a member's tools without reconnecting
          const next = await toolsListedFor(connector, claude.accessToken, 2)
          expect(next.names).not.toContain(ADMIN_PROBE_TOOL)
          const refreshed = await refreshConnector(connector, claude)
          expect(refreshed.status(), await refreshed.text()).toBe(200)
          const { access_token: newToken } = (await refreshed.json()) as {
            readonly access_token: string
          }
          const after = await toolsListedFor(connector, newToken, 3)
          expect(after.names).toContain('crm_contacts_list')
          expect(after.names).not.toContain(ADMIN_PROBE_TOOL)
        })

        await test.step('APP-AI-MCP-AUTH-OAUTH-024: a person who deletes her account through the confirmation link ends her connections: the refresh grant and the unexpired access token are both refused', async () => {
          // GIVEN: Karim has connected Claude, whose tool call works
          const address = mailpit.email('karim.lifetime')
          await createAuthenticatedMember({ email: address, password: 'Karim-Leaving-2026!' })
          const claude = await connectClient(oauthClient, request)
          await expectToolCallServed(await callContactsList(connector, claude.accessToken, 1))

          // WHEN: he deletes his account through the confirmation link
          expect(
            (
              await request.post('/api/auth/delete-user', { data: { callbackURL: '/goodbye' } })
            ).status()
          ).toBe(200)
          const mail = await mailpit.waitForEmail(
            (e) => e.To[0]?.Address === address && /deletion/i.test(e.Subject)
          )
          const href = extractUrlFromEmail(mail.HTML, /delete-user\/callback/)
          const link = new URL((href ?? '').replaceAll('&amp;', '&'))
          const confirmed = await request.get(`${link.pathname}${link.search}`, {
            maxRedirects: 0,
          })
          expect(confirmed.status()).toBeLessThan(400)

          // THEN: the unexpired access token and the refresh grant are both refused
          expect((await callContactsList(connector, claude.accessToken, 2)).status()).toBe(401)
          const refused = await refreshConnector(connector, claude)
          expect(refused.status()).toBe(400)
          expect(await oauthErrorOf(refused)).toBe('invalid_grant')
        })

        await test.step('APP-AI-MCP-AUTH-OAUTH-022: banning an account ends its connections: the refresh grant and the unexpired access token are both refused, and lifting the ban does not bring them back', async () => {
          // GIVEN: Marc has connected Claude, whose tool call works
          const marc = await createAuthenticatedMember({ email: 'marc.lifetime@crm.example' })
          const claude = await connectClient(oauthClient, request)
          await expectToolCallServed(await callContactsList(connector, claude.accessToken, 1))

          // WHEN: an administrator, signed in, bans him
          await createAuthenticatedAdmin({
            email: 'ines.lifetime@crm.example',
            password: 'Ines-Admin-2026!',
            name: 'Inès Morel',
          })
          await adminBanUser(marc.user.id)

          // THEN: the unexpired access token and the refresh grant are both refused
          expect((await callContactsList(connector, claude.accessToken, 2)).status()).toBe(401)
          const refused = await refreshConnector(connector, claude)
          expect(refused.status()).toBe(400)
          expect(await oauthErrorOf(refused)).toBe('invalid_grant')

          // AND: lifting the ban brings neither back
          await adminUnbanUser(marc.user.id)
          expect((await callContactsList(connector, claude.accessToken, 3)).status()).toBe(401)
          expect((await refreshConnector(connector, claude)).status()).toBe(400)
        })

        await test.step('APP-AI-MCP-AUTH-OAUTH-023: resetting an account password through the emailed link ends its connections: the refresh grant and the unexpired access token are both refused', async () => {
          // GIVEN: Lucie has connected Claude, whose tool call works
          const address = mailpit.email('lucie.lifetime')
          await createAuthenticatedMember({ email: address, password: 'Lucie-Before-2026!' })
          const claude = await connectClient(oauthClient, request)
          await expectToolCallServed(await callContactsList(connector, claude.accessToken, 1))

          // WHEN: she resets her password through the emailed link
          const asked = await request.post('/api/auth/request-password-reset', {
            data: { email: address },
          })
          expect(asked.status()).toBe(200)
          const mail = await mailpit.waitForEmail(
            (e) => e.To[0]?.Address === address && /reset/i.test(e.Subject)
          )
          const token = extractTokenFromUrl(mail.HTML, 'token')
          const reset = await request.post('/api/auth/reset-password', {
            data: { token, newPassword: 'Lucie-After-2026!' },
          })
          expect(reset.status()).toBe(200)

          // THEN: the unexpired access token and the refresh grant are both refused
          expect((await callContactsList(connector, claude.accessToken, 2)).status()).toBe(401)
          const refused = await refreshConnector(connector, claude)
          expect(refused.status()).toBe(400)
          expect(await oauthErrorOf(refused)).toBe('invalid_grant')
        })

        await test.step('APP-AI-MCP-AUTH-OAUTH-028: a plain password change keeps the connector, and a password change that signs out the other devices ends it: its refresh grant is refused', async () => {
          // GIVEN: Rémi has connected Claude, whose tool call works
          await createAuthenticatedMember({
            email: 'remi.lifetime@crm.example',
            password: 'Remi-First-2026!',
          })
          const claude = await connectClient(oauthClient, request)
          await expectToolCallServed(await callContactsList(connector, claude.accessToken, 1))

          // WHEN: he changes his password, keeping his other devices
          const kept = await request.post('/api/auth/change-password', {
            data: { currentPassword: 'Remi-First-2026!', newPassword: 'Remi-Second-2026!' },
          })
          expect(kept.status(), await kept.text()).toBe(200)

          // THEN: the connector keeps working and refreshes
          await expectToolCallServed(await callContactsList(connector, claude.accessToken, 2))
          const refreshed = await refreshConnector(connector, claude)
          expect(refreshed.status(), await refreshed.text()).toBe(200)
          const renewed = (await refreshed.json()) as {
            readonly access_token: string
            readonly refresh_token: string
          }
          const stillConnected = {
            ...claude,
            accessToken: renewed.access_token,
            refreshToken: renewed.refresh_token,
          }

          // WHEN: he changes it again, signing out his other devices
          const shutOut = await request.post('/api/auth/change-password', {
            data: {
              currentPassword: 'Remi-Second-2026!',
              newPassword: 'Remi-Third-2026!',
              revokeOtherSessions: true,
            },
          })
          expect(shutOut.status(), await shutOut.text()).toBe(200)

          // THEN: the newest refresh grant and access token are both refused
          const refused = await refreshConnector(connector, stillConnected)
          expect(refused.status()).toBe(400)
          expect(await oauthErrorOf(refused)).toBe('invalid_grant')
          expect((await callContactsList(connector, stillConnected.accessToken, 3)).status()).toBe(
            401
          )
        })

        await test.step('APP-AI-MCP-AUTH-OAUTH-029: an administrator setting an account password ends its connections: the refresh grant and the unexpired access token are both refused', async () => {
          // GIVEN: Yanis has connected Claude, whose tool call works
          const yanis = await createAuthenticatedMember({ email: 'yanis.lifetime@crm.example' })
          const claude = await connectClient(oauthClient, request)
          await expectToolCallServed(await callContactsList(connector, claude.accessToken, 1))

          // WHEN: an administrator, signed in, sets a new password on his account
          await createAuthenticatedAdmin({
            email: 'ines.password.lifetime@crm.example',
            password: 'Ines-Admin-2026!',
            name: 'Inès Morel',
          })
          const set = await request.post('/api/auth/admin/set-user-password', {
            data: { userId: yanis.user.id, newPassword: 'Yanis-Given-2026!' },
          })
          expect(set.status(), await set.text()).toBe(200)

          // THEN: the unexpired access token and the refresh grant are both refused
          expect((await callContactsList(connector, claude.accessToken, 2)).status()).toBe(401)
          const refused = await refreshConnector(connector, claude)
          expect(refused.status()).toBe(400)
          expect(await oauthErrorOf(refused)).toBe('invalid_grant')
        })

        await test.step('APP-AI-MCP-AUTH-OAUTH-030: banning an account through the automation ban action ends its connections as the administrator ban does, and lifting the ban does not bring them back', async () => {
          // GIVEN: Odile has connected Claude, whose tool call works
          const odile = await createAuthenticatedMember({ email: 'odile.lifetime@crm.example' })
          const claude = await connectClient(oauthClient, request)
          await expectToolCallServed(await callContactsList(connector, claude.accessToken, 1))

          // WHEN: the security desk's automation bans her account
          const banned = await connector.post('/api/automations/suspend-account/webhook', {
            data: { userId: odile.user.id },
          })
          expect(banned.status(), await banned.text()).toBe(200)

          // THEN: the refresh grant is refused: the connection has ended
          const refused = await refreshConnector(connector, claude)
          expect(refused.status()).toBe(400)
          expect(await oauthErrorOf(refused)).toBe('invalid_grant')

          // AND: reinstating her brings neither half back
          const reinstated = await connector.post('/api/automations/reinstate-account/webhook', {
            data: { userId: odile.user.id },
          })
          expect(reinstated.status(), await reinstated.text()).toBe(200)
          expect((await callContactsList(connector, claude.accessToken, 2)).status()).toBe(401)
          expect((await refreshConnector(connector, claude)).status()).toBe(400)
        })

        await test.step('APP-AI-MCP-AUTH-OAUTH-031: turning on two-step verification ends the account connections, as it ends its other sessions and API keys: the refresh grant is refused', async () => {
          // GIVEN: Basile has connected Claude, whose tool call works
          const password = 'Basile-Secure-2026!'
          await createAuthenticatedMember({ email: 'basile.lifetime@crm.example', password })
          const claude = await connectClient(oauthClient, request)
          await expectToolCallServed(await callContactsList(connector, claude.accessToken, 1))

          // WHEN: he protects his account with an authenticator app
          const enabled = await request.post('/api/auth/two-factor/enable', { data: { password } })
          expect(enabled.status(), await enabled.text()).toBe(200)
          const secret = ((await enabled.json()) as { readonly totpURI: string }).totpURI.match(
            /secret=([A-Z2-7]+)/
          )?.[1]
          expect(secret, 'the enrolment hands out a secret').toBeDefined()
          const confirmed = await request.post('/api/auth/two-factor/verify-totp', {
            data: { code: generateSync({ secret: secret! }) },
          })
          expect(confirmed.status(), await confirmed.text()).toBe(200)

          // THEN: the refresh grant and the access token are both refused
          const refused = await refreshConnector(connector, claude)
          expect(refused.status()).toBe(400)
          expect(await oauthErrorOf(refused)).toBe('invalid_grant')
          expect((await callContactsList(connector, claude.accessToken, 2)).status()).toBe(401)
        })

        await test.step('APP-AI-MCP-AUTH-OAUTH-032: an administrator lifting a ban through the unban action ends the account connections, even those a ban written directly left standing', async () => {
          // GIVEN: Théo has connected Claude, whose tool call works, and his
          // account is banned by a write to the account itself: the connection
          // is only held off by the live ban check
          const theo = await createAuthenticatedMember({ email: 'theo.lifetime@crm.example' })
          const claude = await connectClient(oauthClient, request)
          await expectToolCallServed(await callContactsList(connector, claude.accessToken, 1))
          await executeQuery('UPDATE auth.user SET banned = true WHERE id = $1', [theo.user.id])
          expect((await callContactsList(connector, claude.accessToken, 2)).status()).toBe(401)

          // WHEN: an administrator, signed in, lifts the ban through the unban action
          await createAuthenticatedAdmin({
            email: 'ines.unban.lifetime@crm.example',
            password: 'Ines-Admin-2026!',
            name: 'Inès Morel',
          })
          await adminUnbanUser(theo.user.id)

          // THEN: neither half comes back
          expect((await callContactsList(connector, claude.accessToken, 3)).status()).toBe(401)
          const refused = await refreshConnector(connector, claude)
          expect(refused.status()).toBe(400)
          expect(await oauthErrorOf(refused)).toBe('invalid_grant')
        })

        await test.step('APP-AI-MCP-AUTH-OAUTH-033: the automation unban action ends the account connections as the administrator one does, even those a ban written directly left standing', async () => {
          // GIVEN: Salomé has connected Claude, and her account is banned by a
          // write to the account itself, which leaves the connection standing
          const salome = await createAuthenticatedMember({ email: 'salome.lifetime@crm.example' })
          const claude = await connectClient(oauthClient, request)
          await expectToolCallServed(await callContactsList(connector, claude.accessToken, 1))
          await executeQuery('UPDATE auth.user SET banned = true WHERE id = $1', [salome.user.id])
          expect((await callContactsList(connector, claude.accessToken, 2)).status()).toBe(401)

          // WHEN: the security desk's automation lifts the ban
          const reinstated = await connector.post('/api/automations/reinstate-account/webhook', {
            data: { userId: salome.user.id },
          })
          expect(reinstated.status(), await reinstated.text()).toBe(200)

          // THEN: neither half comes back
          const refused = await refreshConnector(connector, claude)
          expect(refused.status()).toBe(400)
          expect(await oauthErrorOf(refused)).toBe('invalid_grant')
          expect((await callContactsList(connector, claude.accessToken, 3)).status()).toBe(401)
        })

        await test.step('APP-AI-MCP-AUTH-OAUTH-034: an administrator running the unban action on an account that is not banned leaves its connections standing', async () => {
          // GIVEN: Théo, never banned, has connected Claude
          const theo = await createAuthenticatedMember({ email: 'theo.unbanned@crm.example' })
          const claude = await connectClient(oauthClient, request)
          await expectToolCallServed(await callContactsList(connector, claude.accessToken, 1))

          // WHEN: an administrator runs the unban action on his account
          await createAuthenticatedAdmin({
            email: 'ines.unbanned@crm.example',
            password: 'Ines-Admin-2026!',
            name: 'Inès Morel',
          })
          await adminUnbanUser(theo.user.id)

          // THEN: lifting a ban nobody had ends nothing
          await expectToolCallServed(await callContactsList(connector, claude.accessToken, 2))
          const refreshed = await refreshConnector(connector, claude)
          expect(refreshed.status(), await refreshed.text()).toBe(200)
        })

        await test.step('APP-AI-MCP-AUTH-OAUTH-035: the automation unban action on an account that is not banned leaves its connections standing, as the administrator one does', async () => {
          // GIVEN: Salomé, never banned, has connected Claude
          const salome = await createAuthenticatedMember({ email: 'salome.unbanned@crm.example' })
          const claude = await connectClient(oauthClient, request)
          await expectToolCallServed(await callContactsList(connector, claude.accessToken, 1))

          // WHEN: the automation runs the unban action on her account, to completion
          const completedRuns =
            "SELECT count(*)::int AS count FROM system.automation_runs WHERE status = 'completed'"
          const completedBefore = (await executeQuery(completedRuns)).rows[0].count as number
          const reinstated = await connector.post('/api/automations/reinstate-account/webhook', {
            data: { userId: salome.user.id },
          })
          expect(reinstated.status(), await reinstated.text()).toBe(200)
          await expect
            .poll(async () => (await executeQuery(completedRuns)).rows[0].count, {
              message: 'the unban action ran to completion',
            })
            .toBe(completedBefore + 1)

          // THEN: lifting a ban nobody had ends nothing
          await expectToolCallServed(await callContactsList(connector, claude.accessToken, 2))
          const refreshed = await refreshConnector(connector, claude)
          expect(refreshed.status(), await refreshed.text()).toBe(200)
        })

        await test.step('APP-AI-MCP-AUTH-OAUTH-026: erasing an account with an active connector hard-deletes its consents, refresh tokens and stored access tokens, and the connector is refused', async () => {
          // GIVEN: Sofia has connected Claude; her consent and refresh token are stored
          const sofia = await createAuthenticatedMember({ email: 'sofia.lifetime@crm.example' })
          const claude = await connectClient(oauthClient, request)
          const countFor = async (table: string, clientId: string): Promise<number> =>
            (
              await executeQuery(
                `SELECT count(*)::int AS count FROM auth.${table} WHERE client_id = $1`,
                [clientId]
              )
            ).rows[0].count as number
          expect(await countFor('oauth_consent', claude.clientId)).toBe(1)
          expect(await countFor('oauth_refresh_token', claude.clientId)).toBeGreaterThan(0)

          // WHEN: her account is erased
          expect(
            (
              await request.post('/api/account/delete', {
                headers: { 'Content-Type': 'application/json' },
                data: { confirm: true },
              })
            ).status()
          ).toBe(202)
          await executeQuery(
            `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
            [sofia.user.id]
          )
          const purged = await request.post('/api/account/purge-due', {
            headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
          })
          expect(purged.status()).toBe(200)

          // THEN: nothing of the connection survives, and the connector is refused
          expect(await countFor('oauth_consent', claude.clientId)).toBe(0)
          expect(await countFor('oauth_refresh_token', claude.clientId)).toBe(0)
          expect(await countFor('oauth_access_token', claude.clientId)).toBe(0)
          expect((await callContactsList(connector, claude.accessToken, 2)).status()).toBe(401)
          const refused = await refreshConnector(connector, claude)
          expect(refused.status()).toBe(400)
          expect(await oauthErrorOf(refused)).toBe('invalid_grant')
        })
      } finally {
        await connector.dispose()
      }

      // The life of a connection on the audit trail, on the same server: earlier
      // steps wrote AI-client entries of their own, so each step reads only the
      // entries about the account it walks.
      const auditor = {
        email: 'ines.audit@crm.example',
        password: 'Ines-Admin-2026!',
        name: 'Inès Morel',
      }
      const auditorAccount = await createAuthenticatedAdmin(auditor)
      const entriesAbout = async (accountId: string, action: string) =>
        (await aiClientEntriesSeenBy(request)).filter(
          (entry) => entry.action === action && entry.metadata?.['account'] === accountId
        )
      const auditConnector = await openConnector(playwright, sharedServer.url)
      try {
        await test.step('APP-AI-MCP-AUTH-OAUTH-036: a person allowing a client on the consent screen writes one "connected" entry on the audit trail, acted by her, naming the client and her account, never a token', async () => {
          // GIVEN: Claire, a member, is signed in
          const claire = await createAuthenticatedMember({ email: 'claire.audit@crm.example' })

          // WHEN: she allows Claude on the consent screen
          const claude = await connectClient(oauthClient, request)

          // THEN: one "connected" entry, acted by her, for the grant the console lists
          await signIn(auditor)
          const grantId = await consoleGrantIdOf(request, claire.user.id)
          const connected = await entriesAbout(claire.user.id, 'ai_client.connected')
          expect(connected).toHaveLength(1)
          expect(connected[0]!.actor).toMatchObject({ id: claire.user.id, type: 'user' })
          expect(connected[0]!.resource).toEqual({ type: 'ai_client', id: grantId })
          expect(connected[0]!.severity).toBe('info')
          expect(connected[0]!.result).toBe('success')
          expect(connected[0]!.metadata).toMatchObject({
            client: 'Claude',
            identifiedBy: null,
            redirectOrigin: 'http://localhost:33418',
            account: claire.user.id,
          })
          const written = JSON.stringify(connected[0])
          expect(written).not.toContain(claude.accessToken)
          expect(written).not.toContain(claude.refreshToken)
          expect(written).not.toContain(claude.clientId)
        })

        await test.step('APP-AI-MCP-AUTH-OAUTH-037: a person refusing a client on the consent screen writes one "denied" entry acted by her, and no connection is listed', async () => {
          // GIVEN: Bastien is sent to the consent screen by a client he does not recognise
          const bastien = await createAuthenticatedMember({ email: 'bastien.audit@crm.example' })
          const redirectUri = 'http://localhost:33418/cb-unknown'
          const { client_id } = await oauthClient.registerClient({
            clientName: 'Invoice Helper',
            redirectUris: [redirectUri],
            applicationType: 'native',
            tokenEndpointAuthMethod: 'none',
          })
          const pkce = await generatePkcePair()
          const authorize = await request.get(
            `/api/auth/oauth2/authorize?${new URLSearchParams({
              response_type: 'code',
              client_id,
              redirect_uri: redirectUri,
              scope: 'openid offline_access',
              code_challenge: pkce.codeChallenge,
              code_challenge_method: 'S256',
              resource: await discoverMcpResourceIdentifier(request),
            }).toString()}`,
            { maxRedirects: 0 }
          )
          const consentUrl = new URL(authorize.headers()['location'] ?? '', 'http://localhost')
          expect(consentUrl.pathname, 'the client needs his consent').toBe('/oauth/consent')

          // WHEN: he clicks Deny
          const denied = await request.post('/api/auth/oauth2/consent', {
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            data: { accept: false, oauth_query: consentUrl.search.slice(1) },
          })
          expect(denied.status(), await denied.text()).toBe(200)
          const { url } = (await denied.json()) as { readonly url: string }
          expect(new URL(url).searchParams.get('error')).toBe('access_denied')

          // THEN: one "denied" entry acted by him, no "connected" one, nothing listed for him
          await signIn(auditor)
          const refusals = await entriesAbout(bastien.user.id, 'ai_client.denied')
          expect(refusals).toHaveLength(1)
          expect(refusals[0]!.actor).toMatchObject({ id: bastien.user.id, type: 'user' })
          expect(refusals[0]!.metadata).toMatchObject({
            client: 'Invoice Helper',
            redirectOrigin: 'http://localhost:33418',
          })
          expect(await entriesAbout(bastien.user.id, 'ai_client.connected')).toHaveLength(0)
          const { clients } = (await (await request.get('/api/admin/mcp/clients')).json()) as {
            readonly clients: ReadonlyArray<{ readonly account: { readonly id: string } }>
          }
          expect(clients.some((row) => row.account.id === bastien.user.id)).toBe(false)
        })

        await test.step('APP-AI-MCP-AUTH-OAUTH-038: a person disconnecting a client on her connected apps page writes one "disconnected" entry acted by her with the cause "disconnected", and signing out writes none', async () => {
          // GIVEN: Lucas has connected Claude
          const lucasCredentials = {
            email: 'lucas.audit@crm.example',
            password: 'Lucas-Member-2026!',
          }
          const lucas = await createAuthenticatedMember(lucasCredentials)
          await connectClient(oauthClient, request)

          // WHEN: he signs out everywhere, which ends no connection, then
          // signs in again and disconnects Claude on his connected apps page
          expect((await request.post('/api/auth/revoke-sessions')).status()).toBe(200)
          await signIn(lucasCredentials)
          const { connections } = (await (
            await request.get('/api/account/connected-apps')
          ).json()) as { readonly connections: ReadonlyArray<{ readonly id: string }> }
          expect(connections).toHaveLength(1)
          const ended = await request.delete(`/api/account/connected-apps/${connections[0]!.id}`)
          expect(ended.status(), await ended.text()).toBe(200)

          // THEN: one "disconnected" entry, the disconnect's, acted by him, for
          // the grant his connection was recorded under: the sign-out wrote none
          await signIn(auditor)
          const [connected] = await entriesAbout(lucas.user.id, 'ai_client.connected')
          const disconnections = await entriesAbout(lucas.user.id, 'ai_client.disconnected')
          expect(disconnections).toHaveLength(1)
          expect(disconnections[0]!.actor).toMatchObject({ id: lucas.user.id, type: 'user' })
          expect(disconnections[0]!.resource).toEqual(connected!.resource)
          expect(disconnections[0]!.severity).toBe('warning')
          expect(disconnections[0]!.metadata).toMatchObject({
            client: 'Claude',
            cause: 'disconnected',
          })
        })

        await test.step('APP-AI-MCP-AUTH-OAUTH-039: a refresh token left behind by an ended connection, once refused, writes one "refresh refused" entry acted by the system, and neither a retry nor a made-up token writes another', async () => {
          // GIVEN: Nadia connected Claude, and an ending stopped part way: her
          // consent is gone but the refresh token is still stored
          const nadia = await createAuthenticatedMember({ email: 'nadia.audit@crm.example' })
          const claude = await connectClient(oauthClient, request)
          await signIn(auditor)
          const grantId = await consoleGrantIdOf(request, nadia.user.id)
          await executeQuery('DELETE FROM auth.oauth_consent WHERE user_id = $1', [nadia.user.id])

          // WHEN: Claude presents the refresh token it still holds
          const refused = await refreshConnector(auditConnector, claude)
          expect(refused.status()).toBe(400)
          expect(await oauthErrorOf(refused)).toBe('invalid_grant')

          // THEN: one "refresh refused" entry, acted by the system
          const firstRead = await entriesAbout(nadia.user.id, 'ai_client.refresh_refused')
          expect(firstRead).toHaveLength(1)
          expect(firstRead[0]!.actor).toMatchObject({ id: null, type: 'system' })
          expect(firstRead[0]!.resource).toEqual({ type: 'ai_client', id: grantId })
          expect(firstRead[0]!.result).toBe('failure')
          expect(JSON.stringify(firstRead[0])).not.toContain(claude.refreshToken)

          // WHEN/THEN: a retry and a made-up token write no other
          expect((await refreshConnector(auditConnector, claude)).status()).toBe(400)
          const madeUp = await refreshConnector(auditConnector, {
            ...claude,
            refreshToken: 'not-a-token-this-server-issued-4f1c',
          })
          expect(madeUp.status()).toBe(400)
          expect(await entriesAbout(nadia.user.id, 'ai_client.refresh_refused')).toHaveLength(1)
        })

        await test.step('APP-AI-MCP-AUTH-OAUTH-040: an administrator banning an account writes one "disconnected" entry per connection it ends, acted by the administrator with the cause "ban", and none for an account that connected nothing', async () => {
          // GIVEN: Marc has connected Claude; Paul connected nothing
          const paul = await createAuthenticatedMember({ email: 'paul.audit@crm.example' })
          const marc = await createAuthenticatedMember({ email: 'marc.audit@crm.example' })
          await connectClient(oauthClient, request)
          await signIn(auditor)
          const grantId = await consoleGrantIdOf(request, marc.user.id)

          // WHEN: the administrator bans both accounts
          await adminBanUser(marc.user.id)
          await adminBanUser(paul.user.id)

          // THEN: one entry for Marc's connection, acted by her, cause "ban"; none for Paul
          const disconnections = await entriesAbout(marc.user.id, 'ai_client.disconnected')
          expect(disconnections).toHaveLength(1)
          expect(disconnections[0]!.actor).toMatchObject({
            id: auditorAccount.user.id,
            type: 'user',
          })
          expect(disconnections[0]!.resource).toEqual({ type: 'ai_client', id: grantId })
          expect(disconnections[0]!.metadata).toMatchObject({ client: 'Claude', cause: 'ban' })
          expect(await entriesAbout(paul.user.id, 'ai_client.disconnected')).toHaveLength(0)
        })

        await test.step('APP-AI-MCP-AUTH-OAUTH-041: a person resetting her password through the emailed link writes one "disconnected" entry acted by her account with the cause "password_reset"', async () => {
          // GIVEN: Lucie has connected Claude
          const address = mailpit.email('lucie.audit')
          const lucie = await createAuthenticatedMember({
            email: address,
            password: 'Lucie-Before-2026!',
          })
          await connectClient(oauthClient, request)

          // WHEN: she resets her password through the emailed link
          const asked = await request.post('/api/auth/request-password-reset', {
            data: { email: address },
          })
          expect(asked.status()).toBe(200)
          const mail = await mailpit.waitForEmail(
            (e) => e.To[0]?.Address === address && /reset/i.test(e.Subject)
          )
          const token = extractTokenFromUrl(mail.HTML, 'token')
          const reset = await request.post('/api/auth/reset-password', {
            data: { token, newPassword: 'Lucie-After-2026!' },
          })
          expect(reset.status()).toBe(200)

          // THEN: one "disconnected" entry, acted by her account, cause "password_reset"
          await signIn(auditor)
          const disconnections = await entriesAbout(lucie.user.id, 'ai_client.disconnected')
          expect(disconnections).toHaveLength(1)
          expect(disconnections[0]!.actor).toMatchObject({ id: lucie.user.id, type: 'user' })
          expect(disconnections[0]!.metadata).toMatchObject({ cause: 'password_reset' })
        })

        await test.step('APP-AI-MCP-AUTH-OAUTH-042: the automation ban action writes one "disconnected" entry per connection it ends, acted by the automation and naming it, with the cause "ban"', async () => {
          // GIVEN: Odile has connected Claude
          const odile = await createAuthenticatedMember({ email: 'odile.audit@crm.example' })
          await connectClient(oauthClient, request)

          // WHEN: the security desk's automation bans her account
          const banned = await auditConnector.post('/api/automations/suspend-account/webhook', {
            data: { userId: odile.user.id },
          })
          expect(banned.status(), await banned.text()).toBe(200)

          // THEN: one "disconnected" entry, acted by the automation, naming it
          await signIn(auditor)
          const disconnections = await entriesAbout(odile.user.id, 'ai_client.disconnected')
          expect(disconnections).toHaveLength(1)
          expect(disconnections[0]!.actor).toMatchObject({ id: null, type: 'automation' })
          expect(disconnections[0]!.metadata).toMatchObject({
            cause: 'ban',
            automation: 'suspend-account',
          })
        })

        await test.step('APP-AI-MCP-AUTH-OAUTH-043: the MCP tool-call ledger names the OAuth client a call came through by its stored id, and names none for a call made with an API key', async () => {
          // GIVEN: Hugo reaches the contacts through Claude and through an API key
          const hugo = await createAuthenticatedMember({ email: 'hugo.audit@crm.example' })
          const key = await createApiKey({ name: 'hugo-script' })
          const claude = await connectClient(oauthClient, request)

          // WHEN: Claude lists the contacts, then his script does
          await expectToolCallServed(await callContactsList(auditConnector, claude.accessToken, 1))
          const params = { name: 'crm_contacts_list', arguments: {} }
          const scripted = await auditConnector.post('/mcp', {
            headers: buildMcpRequestHeaders('tools/call', params, asApiKey(key.key)),
            data: buildMcpRequestBody(2, 'tools/call', params),
          })
          await expectToolCallServed(scripted)

          // THEN: only Claude's call names a client, by its stored id
          const clientRow = await executeQuery(
            'SELECT id FROM auth.oauth_client WHERE client_id = $1',
            [claude.clientId]
          )
          const ledger = await executeQuery(
            `SELECT oauth_client_id FROM system.ai_tool_calls
              WHERE caller_id = $1 AND tool_name = 'crm_contacts_list'
              ORDER BY created_at`,
            [hugo.user.id]
          )
          expect(
            ledger.rows.map(
              (row: { readonly oauth_client_id: string | null }) => row.oauth_client_id
            )
          ).toEqual([clientRow.rows[0].id, null])
        })

        await test.step('APP-AI-MCP-AUTH-OAUTH-044: a person with a live connector finds it in her data export, named as her connected apps page names it and with the access it holds, with no token or client id, and her act of connecting it among her audited acts', async () => {
          // GIVEN: Jeanne has connected Claude
          await createAuthenticatedMember({ email: 'jeanne.audit@crm.example' })
          const claude = await connectClient(oauthClient, request)
          const page = (await (await request.get('/api/account/connected-apps')).json()) as {
            readonly connections: ReadonlyArray<{
              readonly connectedAt: string
              readonly access: string
            }>
          }

          // WHEN: she downloads her data
          const response = await request.get('/api/account/export')
          expect(response.status()).toBe(200)
          const body = (await response.json()) as {
            readonly connectedApps?: ReadonlyArray<Record<string, unknown>>
            readonly auditTrail?: ReadonlyArray<{
              readonly action: string
              readonly resourceType: string
            }>
          }

          // THEN: the connection with the page's fields, no credential, her act listed
          expect(body.connectedApps).toHaveLength(1)
          expect(body.connectedApps![0]).toMatchObject({
            name: 'Claude',
            identifiedBy: null,
            redirectOrigin: 'http://localhost:33418',
            connectedAt: page.connections[0]!.connectedAt,
            access: page.connections[0]!.access,
          })
          expect(Object.keys(body.connectedApps![0]!).sort()).toEqual([
            'access',
            'connectedAt',
            'identifiedBy',
            'lastActiveAt',
            'name',
            'redirectOrigin',
          ])
          const written = JSON.stringify(body)
          expect(written).not.toContain(claude.accessToken)
          expect(written).not.toContain(claude.refreshToken)
          expect(written).not.toContain(claude.clientId)
          expect(body.auditTrail).toContainEqual(
            expect.objectContaining({ action: 'ai_client.connected', resourceType: 'ai_client' })
          )
        })

        await test.step('APP-AI-MCP-AUTH-OAUTH-045: erasing an account that holds a live connection keeps the trail entries about it, with no address or name of hers and her id gone from the actor', async () => {
          // GIVEN: Sofia Renard has connected Claude
          const sofiaCredentials = {
            email: 'sofia.renard.audit@crm.example',
            password: 'Sofia-Member-2026!',
            name: 'Sofia Renard',
          }
          const sofia = await createAuthenticatedMember(sofiaCredentials)
          await connectClient(oauthClient, request)

          // WHEN: her account is erased
          const scheduled = await request.post('/api/account/delete', {
            headers: { 'Content-Type': 'application/json' },
            data: { confirm: true },
          })
          expect(scheduled.status()).toBe(202)
          await executeQuery(
            `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
            [sofia.user.id]
          )
          const purged = await request.post('/api/account/purge-due', {
            headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
          })
          expect(purged.status()).toBe(200)

          // THEN: the "connected" entry about her account stands, with no
          // address or name of hers, and her id gone from the actor
          await signIn(auditor)
          const connected = await entriesAbout(sofia.user.id, 'ai_client.connected')
          expect(connected).toHaveLength(1)
          expect(connected[0]!.actor.id).toBeNull()
          expect(connected[0]!.actor.email).toBeUndefined()
          const written = JSON.stringify(await aiClientEntriesSeenBy(request))
          expect(written).not.toContain(sofiaCredentials.email)
          expect(written).not.toContain(sofiaCredentials.name)
        })

        await test.step('APP-AI-MCP-AUTH-OAUTH-048: a person changing a connected client\'s access on her connected apps page writes one "access changed" entry acted by her with the new and the previous access, a change to the same access writes none, and the "connected" entry says what access the Allow gave', async () => {
          // GIVEN: Nadia, a member who may change contacts here, has connected
          // Claude with the access the Allow recorded
          const nadia = await createAuthenticatedMember({
            email: 'nadia.access@crm.example',
            password: 'Nadia-Member-2026!',
          })
          const nadiaId = nadia.user.id
          await connectClient(oauthClient, request)
          const { connections } = (await (
            await request.get('/api/account/connected-apps')
          ).json()) as {
            readonly connections: ReadonlyArray<{ readonly id: string; readonly access: string }>
          }
          const given = connections[0]!.access
          const other = given === 'full' ? 'read' : 'full'

          // WHEN: she changes it to the other access, then again to that same access
          const changeTo = (access: string) =>
            request.patch(`/api/account/connected-apps/${connections[0]!.id}`, {
              data: { access },
            })
          const changed = await changeTo(other)
          expect(changed.status(), await changed.text()).toBe(200)
          const repeated = await changeTo(other)
          expect(repeated.status(), await repeated.text()).toBe(200)

          // THEN: one "access changed" entry acted by her, with the new and the
          // previous access, and her "connected" entry says what the Allow gave
          await signIn(auditor)
          const changes = await entriesAbout(nadiaId, 'ai_client.access_changed')
          expect(changes).toHaveLength(1)
          expect(changes[0]!.actor).toMatchObject({ id: nadiaId, type: 'user' })
          expect(changes[0]!.severity).toBe('info')
          expect(changes[0]!.metadata).toMatchObject({
            client: 'Claude',
            account: nadiaId,
            access: other,
            previousAccess: given,
          })
          const [connected] = await entriesAbout(nadiaId, 'ai_client.connected')
          expect(changes[0]!.resource).toEqual(connected!.resource)
          expect(connected!.metadata).toMatchObject({ access: given })
        })
      } finally {
        await auditConnector.dispose()
      }

      // -046 and -047 share one boot whose accounts may also sign in by a
      // mailed link, so an invited account gets in before it accepts.
      const invitationAdmin = {
        email: 'ines.invitations@crm.example',
        password: 'Ines-Admin-2026!',
        name: 'Inès Morel',
      }

      const { invitationAdminId } =
        await test.step('APP-AI-MCP-AUTH-OAUTH-046: revoking an invitation whose account got in another way and connected a client writes one "disconnected" entry per connection the revoke ends, acted by the administrator with the cause "invitation_revoked"', async () => {
          await startServerWithSchema(CONTACTS_BOOK_WITH_MAILED_LINK, {
            freshDatabase: true,
            env: { MCP_ENABLED: 'true' },
          })
          const admin = await createAuthenticatedAdmin(invitationAdmin)
          const noeAddress = mailpit.email('noe.invited.regression')
          const noe = await inviteAndSlipIn(request, mailpit, executeQuery, noeAddress)
          await connectClient(oauthClient, request)
          await signIn(invitationAdmin)
          const grantId = await consoleGrantIdOf(request, noe.userId)
          const revoked = await request.delete(
            `/api/admin/invitations/${await invitationIdFor(request, noeAddress)}`
          )
          expect(revoked.status(), await revoked.text()).toBe(200)
          const disconnections = (await aiClientEntriesSeenBy(request)).filter(
            (entry) => entry.action === 'ai_client.disconnected'
          )
          expect(disconnections).toHaveLength(1)
          expect(disconnections[0]!.actor).toMatchObject({ id: admin.user.id, type: 'user' })
          expect(disconnections[0]!.resource).toEqual({ type: 'ai_client', id: grantId })
          expect(disconnections[0]!.severity).toBe('warning')
          expect(disconnections[0]!.metadata).toMatchObject({
            client: 'Claude',
            account: noe.userId,
            cause: 'invitation_revoked',
          })
          return { invitationAdminId: admin.user.id }
        })

      await test.step('APP-AI-MCP-AUTH-OAUTH-047: declining an invitation whose account holds a connection and is banned by the decline writes one "disconnected" entry per connection the decline ends, acted by that account with the cause "invitation_declined"', async () => {
        const noeAddress = mailpit.email('noe.declining.regression')
        const noe = await inviteAndSlipIn(request, mailpit, executeQuery, noeAddress)
        await connectClient(oauthClient, request)
        await executeQuery(`UPDATE auth."user" SET email_verified = false WHERE id = $1`, [
          noe.userId,
        ])
        await executeQuery(`UPDATE auth.verification SET value = $1 WHERE identifier = $2`, [
          noe.userId,
          `invitation:${noe.invitationToken}`,
        ])
        await signIn(invitationAdmin)
        const grantId = await consoleGrantIdOf(request, noe.userId)
        const declined = await request.post('/api/auth/decline-invitation', {
          data: { token: noe.invitationToken },
        })
        expect(declined.status(), await declined.text()).toBe(200)
        const users = (await (
          await request.get('/api/auth/admin/list-users', { params: { limit: '100' } })
        ).json()) as {
          readonly users: ReadonlyArray<{ readonly id: string; readonly banned?: boolean | null }>
        }
        expect(users.users.find((user) => user.id === noe.userId)?.banned).toBe(true)
        const disconnections = (await aiClientEntriesSeenBy(request)).filter(
          (entry) =>
            entry.action === 'ai_client.disconnected' && entry.metadata?.['account'] === noe.userId
        )
        expect(disconnections).toHaveLength(1)
        expect(disconnections[0]!.actor).toMatchObject({ id: noe.userId, type: 'user' })
        expect(disconnections[0]!.actor.id).not.toBe(invitationAdminId)
        expect(disconnections[0]!.resource).toEqual({ type: 'ai_client', id: grantId })
        expect(disconnections[0]!.metadata).toMatchObject({
          client: 'Claude',
          account: noe.userId,
          cause: 'invitation_declined',
        })
      })

      // From here on each criterion needs a server started with another
      // BASE_URL or bind, so the steps reboot.
      await test.step('APP-AI-MCP-AUTH-OAUTH-018: a client of an older protocol revision signed in by OAuth completes the handshake and lists the tools of the account that signed in', async () => {
        // GIVEN: a table the member may use and a member who connected a client by OAuth
        await startServerWithSchema(
          {
            name: 'crm',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'email' }] }],
          },
          { env: { MCP_ENABLED: 'true', MCP_AUTH_STRATEGY: 'oauth2' }, freshDatabase: true }
        )
        await createAuthenticatedMember({ email: 'margaux@atelier-crm.example' })
        const bearer = {
          Authorization: `Bearer ${await acquireMcpAccessToken(oauthClient, request)}`,
        }
        // WHEN: the client speaks 2025-06-18
        const handshake = await postLegacy(request, bearer, {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-06-18',
            capabilities: {},
            clientInfo: { name: 'claude-ai', version: '0.1.0' },
          },
        })
        const listed = await postLegacy(
          request,
          bearer,
          { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
          '2025-06-18'
        )
        // THEN: answered in that revision, with the member's catalogue
        expect(handshake.result?.protocolVersion).toBe('2025-06-18')
        expect((listed.result?.tools ?? []).map((tool) => tool.name)).toContain(
          'crm_contacts_create'
        )
        // AND: without the token, the same request is challenged
        const anonymous = await request.post('/mcp', {
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
          },
          data: {
            jsonrpc: '2.0',
            id: 1,
            method: 'initialize',
            params: {
              protocolVersion: '2025-06-18',
              capabilities: {},
              clientInfo: { name: 'x', version: '1' },
            },
          },
        })
        expect(anonymous.status()).toBe(401)
        expect(anonymous.headers()['www-authenticate'] ?? '').toContain('resource_metadata=')
      })

      await test.step('APP-AI-MCP-AUTH-OAUTH-020: the consent screen names every table the account can use, a table it reaches only through a group included, exactly the tables its MCP tools serve', async () => {
        // GIVEN: an office app with MCP on and two tables — `shifts`,
        // which every member may use, and `payslips`, which only the `payroll`
        // group may use — and two members: Marc, in that group, and Nina, not
        const password = 'Office-Consent-2026!'
        await startServerWithSchema(
          {
            name: 'office',
            auth: { ...MCP_AUTH, groups: [{ name: 'payroll' }] },
            tables: [
              {
                name: 'shifts',
                fields: [{ name: 'shift', type: 'single-line-text' as const }],
                permissions: {
                  read: ['admin', 'member'],
                  create: ['admin', 'member'],
                  update: ['admin', 'member'],
                  delete: ['admin', 'member'],
                },
              },
              {
                name: 'payslips',
                fields: [{ name: 'employee', type: 'single-line-text' as const }],
                permissions: {
                  read: ['admin', 'group:payroll'],
                  create: ['admin', 'group:payroll'],
                  update: ['admin', 'group:payroll'],
                  delete: ['admin'],
                },
              },
            ],
          },
          { env: { MCP_ENABLED: 'true' }, freshDatabase: true }
        )
        const admin = { email: 'ines@office.example', password, name: 'Inès Morel' }
        const marc = { email: 'marc@office.example', password, name: 'Marc Petit' }
        const nina = { email: 'nina@office.example', password, name: 'Nina Roux' }
        await createAuthenticatedAdmin(admin)
        const { user: marcUser } = await createAuthenticatedMember(marc)
        await createAuthenticatedMember(nina)
        await signIn(admin)
        const listed = await request.get('/api/auth/organization/list-teams')
        const { teams } = (await listed.json()) as {
          teams: readonly { id: string; name: string }[]
        }
        const payroll = teams.find((team) => team.name === 'payroll')
        expect(payroll, 'the payroll group exists').toBeDefined()
        const joined = await request.post('/api/auth/organization/add-team-member', {
          data: { teamId: payroll!.id, userId: marcUser.id },
        })
        expect(joined.status()).toBe(200)
        const { client_id: claudeId } = await oauthClient.registerClient({
          clientName: 'Claude',
          redirectUris: ['http://localhost:33418/cb-consent-reach'],
          applicationType: 'native',
          tokenEndpointAuthMethod: 'none',
        })

        /** The tables a person's consent screen names, and those her MCP tools serve. */
        const reachOf = async (person: { readonly email: string; readonly password: string }) => {
          await signIn(person)
          // WHEN: she opens the consent screen for the client
          const consent = await request.get(`/oauth/consent?client_id=${claudeId}`)
          expect(consent.status()).toBe(200)
          const html = await consent.text()
          const list = /<ul[^>]*data-testid="oauth-consent-tables"[^>]*>([\s\S]*?)<\/ul>/.exec(html)
          const named = [...(list?.[1] ?? '').matchAll(/<li[^>]*>([^<]*)<\/li>/g)]
            .map((match) => match[1]!.trim())
            .sort()
          // AND: signs the client in, and the client lists its tools as her
          const token = await acquireMcpAccessToken(oauthClient, request)
          await mcpClient.connect('http', token)
          const { tools } = await mcpClient.listTools()
          const served = ['payslips', 'shifts'].filter((table) =>
            tools.some((tool) => tool.name.startsWith(`office_${table}_`))
          )
          return { named, served }
        }

        const marcReach = await reachOf(marc)
        const ninaReach = await reachOf(nina)

        // THEN: the tools serve Marc both tables — payslips through his group —
        // and Nina only shifts (the control: the group grant is real)
        expect(marcReach.served).toEqual(['payslips', 'shifts'])
        expect(ninaReach.served).toEqual(['shifts'])

        // AND: each consent screen names exactly the tables that person's tools
        // serve — Marc's names payslips, which he reaches only through the group
        expect(marcReach.named).toEqual(marcReach.served)
        expect(ninaReach.named).toEqual(ninaReach.served)
      })

      const mcpApp = CRM_WITH_PAYROLL

      await test.step('APP-AI-MCP-AUTH-OAUTH-011: MCP_ENABLED with a BASE_URL on http at a public host refuses to start and says to use https, while an https or a loopback BASE_URL starts', async () => {
        // GIVEN/WHEN: MCP is on with a public http origin. THEN: the boot is refused, naming BASE_URL and https
        await expect(
          startServerWithSchema(mcpApp, {
            env: {
              MCP_ENABLED: 'true',
              BASE_URL: 'http://crm.example.com',
              SOVRIUM_ALLOW_INSECURE: '',
            },
          })
        ).rejects.toThrow(/BASE_URL[\s\S]*https/)

        // AND (control): a loopback http origin starts
        await startServerWithSchema(mcpApp, {
          env: {
            MCP_ENABLED: 'true',
            BASE_URL: 'http://localhost:3000',
            SOVRIUM_ALLOW_INSECURE: '',
          },
        })
        expect((await request.get('/.well-known/oauth-protected-resource')).status()).toBe(200)

        // AND (control): an https origin starts; the next steps run on this server
        await startServerWithSchema(mcpApp, {
          env: { MCP_ENABLED: 'true', BASE_URL: PUBLIC_BASE_URL, SOVRIUM_ALLOW_INSECURE: '' },
        })
        expect((await request.get('/.well-known/oauth-protected-resource')).status()).toBe(200)
      })

      // The https server of the step above, reached the way a proxy forwards a request.
      const httpsServer = await startServerWithSchema(mcpApp, {
        env: { MCP_ENABLED: 'true', BASE_URL: PUBLIC_BASE_URL, SOVRIUM_ALLOW_INSECURE: '' },
        reuseIfSame: true,
      })
      const publicHost = new URL(PUBLIC_BASE_URL).host
      const madeUp = `made_up_${randomOpaqueToken()}`

      await test.step('APP-AI-MCP-AUTH-OAUTH-013: behind a proxy with an https BASE_URL, a made-up bearer token is refused 401 with the same resource_metadata challenge as no token, never 500', async () => {
        // GIVEN (control): a call with no token gets the RFC 9728 challenge
        const noToken = await listToolsBehindProxy(httpsServer.url, publicHost)
        expect(noToken.status, noToken.body).toBe(401)
        const challenge = noToken.headers['www-authenticate'] ?? ''
        expect(challenge).toMatch(/^Bearer /)
        expect(challenge).toContain(
          `resource_metadata="${PUBLIC_BASE_URL}/.well-known/oauth-protected-resource`
        )

        // WHEN: a client sends a token the app never issued. THEN: 401 with a Bearer challenge and the same pointer
        const refused = await listToolsBehindProxy(httpsServer.url, publicHost, madeUp)
        expect(refused.status, refused.body).toBe(401)
        const refusedChallenge = refused.headers['www-authenticate'] ?? ''
        expect(refusedChallenge).toMatch(/^Bearer /)
        const resourceMetadata = /resource_metadata="[^"]*"/.exec(challenge)?.[0]
        expect(resourceMetadata).toBeDefined()
        expect(refusedChallenge).toContain(resourceMetadata)
      })

      const claireToken = await mintTokenBehindHttpsBaseUrl(playwright, httpsServer.url, (userId) =>
        executeQuery("UPDATE auth.user SET role = 'admin' WHERE id = $1", [userId])
      )

      await test.step('APP-AI-MCP-AUTH-OAUTH-014: behind a proxy with an https BASE_URL, a genuine OAuth access token is accepted and tools/list answers for the user who signed in', async () => {
        // WHEN: the client lists its tools through the proxy with Claire's token
        const proxied = await listToolsBehindProxy(httpsServer.url, publicHost, claireToken)

        // THEN: 200 with Claire's admin tools, exactly the ones listed without a proxy
        expect(proxied.status, proxied.body).toBe(200)
        const proxiedTools = toolNamesOf(proxied.body)
        expect(proxiedTools).toContain(ADMIN_PROBE_TOOL)
        const direct = await request.post('/mcp', {
          headers: buildMcpRequestHeaders('tools/list', {}, claireToken),
          data: buildMcpRequestBody(2, 'tools/list', {}),
        })
        expect(direct.status()).toBe(200)
        expect([...proxiedTools].sort()).toEqual([...toolNamesOf(await direct.text())].sort())
      })

      await test.step('APP-AI-MCP-AUTH-OAUTH-015: the host a request names never changes the token check: through an unreachable or an unrelated host, a genuine token is still accepted and a made-up one still refused 401', async () => {
        // WHEN/THEN: through a host that never resolves, and through an unrelated one,
        // the genuine token is accepted and the made-up one refused 401
        const hosts = [UNREACHABLE_PUBLIC_HOST, 'intranet.example.org']
        for (const host of hosts) {
          const genuine = await listToolsBehindProxy(httpsServer.url, host, claireToken)
          expect(genuine.status, genuine.body).toBe(200)
          expect(toolNamesOf(genuine.body)).toContain(ADMIN_PROBE_TOOL)
          const refused = await listToolsBehindProxy(httpsServer.url, host, madeUp)
          expect(refused.status, refused.body).toBe(401)
          expect(refused.headers['www-authenticate'] ?? '').toContain('resource_metadata')
        }
      })

      await test.step('APP-AI-MCP-AUTH-OAUTH-017: behind a proxy with an https BASE_URL, a DPoP proof naming the public /mcp address is accepted, and one naming the listener address is refused 401 with error="invalid_dpop_proof"', async () => {
        // GIVEN: Nadia's client holds a token bound to its DPoP key on the https server
        const clientKey = await newDpopKey()
        const token = await mintTokenBehindHttpsBaseUrl(
          playwright,
          httpsServer.url,
          (userId) => executeQuery("UPDATE auth.user SET role = 'admin' WHERE id = $1", [userId]),
          { email: 'nadia@crm.example.com', dpopKey: clientKey }
        )
        const listToolsWithProof = async (proofUrl: string) =>
          postBehindProxy(httpsServer.url, '/mcp', {
            publicHost,
            json: buildMcpRequestBody(1, 'tools/list', {}),
            headers: {
              ...buildMcpRequestHeaders('tools/list', {}),
              accept: 'application/json, text/event-stream',
              authorization: `DPoP ${token}`,
              dpop: await dpopProof(clientKey, proofUrl, token),
            },
          })

        // WHEN/THEN: a proof naming the public address is answered with her tools
        const publicProof = await listToolsWithProof(`${PUBLIC_BASE_URL}/mcp`)
        expect(publicProof.status, publicProof.body).toBe(200)
        expect(toolNamesOf(publicProof.body)).toContain(ADMIN_PROBE_TOOL)

        // WHEN/THEN: a proof naming the listener's own address is refused
        const listenerProof = await listToolsWithProof(new URL('/mcp', httpsServer.url).href)
        expect(listenerProof.status, listenerProof.body).toBe(401)
        expect(listenerProof.headers['www-authenticate'] ?? '').toContain(
          'error="invalid_dpop_proof"'
        )
      })

      await test.step('APP-AI-MCP-AUTH-OAUTH-050: an app on a public https address answers every discovery value Claude’s connector directory reads: the 401 challenge, the resource equal to its MCP address, its issuer first, metadata-document clients, public clients, S256 and offline access', async () => {
        // WHEN: Claude calls /mcp with no token, then reads both documents
        const challenged = await listToolsBehindProxy(httpsServer.url, publicHost)
        const resource = JSON.parse(
          (
            await getAddressedTo(
              httpsServer.url,
              '/.well-known/oauth-protected-resource/mcp',
              publicHost
            )
          ).body
        ) as { readonly resource?: string; readonly authorization_servers?: readonly string[] }
        const metadata = JSON.parse(
          (
            await getAddressedTo(
              httpsServer.url,
              '/.well-known/oauth-authorization-server/api/auth',
              publicHost
            )
          ).body
        ) as Readonly<Record<string, unknown>>
        // THEN: every value the directory reads is there
        expect(challenged.status).toBe(401)
        expect(challenged.headers['www-authenticate'] ?? '').toContain(
          `resource_metadata="${PUBLIC_BASE_URL}/.well-known/oauth-protected-resource`
        )
        expect(resource.resource).toBe(`${PUBLIC_BASE_URL}/mcp`)
        expect(resource.authorization_servers?.[0]).toBe(`${PUBLIC_BASE_URL}/api/auth`)
        expect(metadata['client_id_metadata_document_supported']).toBe(true)
        expect(metadata['token_endpoint_auth_methods_supported']).toContain('none')
        expect(metadata['code_challenge_methods_supported']).toEqual(['S256'])
        expect(metadata['scopes_supported']).toContain('offline_access')
        expect(metadata['grant_types_supported']).toContain('refresh_token')
      })

      await test.step('APP-AI-MCP-AUTH-OAUTH-049: an app answering on several hostnames describes one OAuth identity on all of them, the one BASE_URL gives; after BASE_URL moves to a new domain, a token issued under the old one is refused 401 with a challenge naming the new address', async () => {
        for (const host of ['www.crm.example.com', 'crm-4821.osc-fr1.scalingo.io']) {
          // WHEN: the discovery documents and /mcp are addressed to another name
          const resource = await getAddressedTo(
            httpsServer.url,
            '/.well-known/oauth-protected-resource/mcp',
            host
          )
          const authorization = await getAddressedTo(
            httpsServer.url,
            '/.well-known/oauth-authorization-server/api/auth',
            host
          )
          const challenged = await listToolsBehindProxy(httpsServer.url, host)
          // THEN: every answer names the identity BASE_URL gives
          expect(JSON.parse(resource.body), host).toMatchObject({
            resource: `${PUBLIC_BASE_URL}/mcp`,
            authorization_servers: [`${PUBLIC_BASE_URL}/api/auth`],
          })
          expect(JSON.parse(authorization.body), host).toMatchObject({
            issuer: `${PUBLIC_BASE_URL}/api/auth`,
          })
          expect(challenged.status, host).toBe(401)
          expect(challenged.headers['www-authenticate'] ?? '', host).toContain(
            `resource_metadata="${PUBLIC_BASE_URL}/.well-known/oauth-protected-resource`
          )
        }

        // GIVEN: Ines connected a client while the app lived at https://crm.example.com
        const oldToken = await mintTokenBehindHttpsBaseUrl(
          playwright,
          httpsServer.url,
          (userId) => executeQuery("UPDATE auth.user SET role = 'admin' WHERE id = $1", [userId]),
          { email: 'ines@crm.example.com' }
        )
        // WHEN: the operator renames the domain and restarts on the same database
        const renamed = 'https://crm.example.org'
        const after = await startServerWithSchema(mcpApp, {
          env: { MCP_ENABLED: 'true', BASE_URL: renamed, SOVRIUM_ALLOW_INSECURE: '' },
        })
        // THEN: the old token is refused on both names, pointed at the new address
        for (const host of ['crm.example.org', 'crm.example.com']) {
          const refused = await listToolsBehindProxy(after.url, host, oldToken)
          expect(refused.status, host).toBe(401)
          expect(refused.headers['www-authenticate'] ?? '', host).toContain(
            `resource_metadata="${renamed}/.well-known/oauth-protected-resource`
          )
        }
        // AND: the new address's document names the new resource
        const resource = await getAddressedTo(
          after.url,
          '/.well-known/oauth-protected-resource/mcp',
          'crm.example.org'
        )
        expect(JSON.parse(resource.body)).toMatchObject({ resource: `${renamed}/mcp` })
      })

      await test.step('APP-AI-MCP-AUTH-OAUTH-012: MCP_ENABLED with no BASE_URL on a non-loopback bind starts and warns that BASE_URL should be set to the public https address', async () => {
        // GIVEN/WHEN: MCP is on, the server binds every interface, and BASE_URL is unset
        await startServerWithSchema(mcpApp, {
          mode: 'spawn',
          env: { MCP_ENABLED: 'true', SOVRIUM_BIND_HOST: '0.0.0.0', BASE_URL: '' },
        })

        // THEN: it starts, and exactly one line warns that MCP needs an https BASE_URL
        expect((await request.get('/.well-known/oauth-protected-resource')).status()).toBe(200)
        const mcpWarning = serverOutput()
          .split('\n')
          .filter(
            (line) => line.includes('BASE_URL') && (line.includes('MCP') || line.includes('/mcp'))
          )
        expect(mcpWarning, serverOutput()).toHaveLength(1)
        expect(mcpWarning[0]).toMatch(/https/)
      })

      await test.step('APP-AI-MCP-AUTH-OAUTH-019: with MCP_MOUNT_PATH set, the challenge, the protected-resource document and the token audience all name the address MCP is mounted at, and a token for it is accepted there', async () => {
        // GIVEN: MCP mounted at /api/mcp. Booted last but one: an in-process
        // boot keeps the variables an earlier boot of the same test set, and
        // only the -008 boot, refused before it mounts anything, follows.
        await startServerWithSchema(
          { name: 'crm', auth: { strategies: [{ type: 'emailAndPassword' }] } },
          {
            env: {
              BASE_URL: '',
              MCP_ENABLED: 'true',
              MCP_AUTH_STRATEGY: 'oauth2',
              MCP_MOUNT_PATH: '/api/mcp',
            },
            freshDatabase: true,
          }
        )
        await createAuthenticatedMember({ email: 'margaux@atelier-crm.example' })
        // WHEN: a client calls the mounted address without a token
        const challenged = await request.post('/api/mcp', {
          headers: buildMcpRequestHeaders('server/discover', {}),
          data: buildMcpRequestBody(1, 'server/discover', {}),
        })
        // THEN: the challenge and the document name the mounted address
        expect(challenged.status()).toBe(401)
        const metadataUrl = new URL(
          /resource_metadata="([^"]+)"/.exec(challenged.headers()['www-authenticate'] ?? '')?.[1] ??
            'http://missing.invalid/'
        )
        expect(metadataUrl.pathname).toBe('/.well-known/oauth-protected-resource/api/mcp')
        const metadata = await request.get(metadataUrl.pathname)
        expect(metadata.status()).toBe(200)
        const resource = ((await metadata.json()) as { resource?: string }).resource
        expect(resource).toBe(`${metadataUrl.origin}/api/mcp`)
        // AND: a token minted for that resource is accepted there
        const redirectUri = 'http://localhost:33418/cb-mounted'
        const { client_id } = await oauthClient.registerClient({
          clientName: 'mounted-client',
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
          resource,
        })
        const tokens = await oauthClient.exchangeCode({
          clientId: client_id,
          code,
          redirectUri,
          codeVerifier: pkce.codeVerifier,
          resource,
        })
        await mcpClient.connect('http', tokens.access_token, { mountPath: '/api/mcp' })
        expect((await mcpClient.discover()).supportedVersions).toContain('2026-07-28')
      })

      await test.step('APP-AI-MCP-AUTH-OAUTH-008: explicit oauth2 strategy with no app.auth fails to start', async () => {
        // WHEN/THEN: Boot rejects oauth2-strategy without app.auth wired
        await expect(
          startServerWithSchema(
            { name: 'crm' },
            { env: { MCP_ENABLED: 'true', MCP_AUTH_STRATEGY: 'oauth2' } }
          )
        ).rejects.toThrow(/oauth2|app\.auth|Better Auth/i)
      })
    }
  )
})
