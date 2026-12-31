/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { request as playwrightRequest } from '@playwright/test'
import { test, expect } from '@/specs/fixtures'
import { findAutomationRunsByName } from '@/specs/fixtures/automations'
import {
  buildMcpRequestBody,
  buildMcpRequestHeaders,
  discoverMcpResourceIdentifier,
} from '@/specs/fixtures/mcp'
import { generatePkcePair } from '@/specs/fixtures/oauth'
import { bootRefusal } from '@/specs/fixtures/posture-flags'
import { createTelemetryCollector, type TelemetryCollector } from '@/specs/fixtures/telemetry'
import type { MailpitHelper } from '@/specs/fixtures/email'
import type { OAuthTestHelper } from '@/specs/fixtures/oauth'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for network access rules (`auth.networkAccess`) and the console's
 * network (`SOVRIUM_CONSOLE_ALLOWED_NETWORKS`)
 *
 * User Story: US-SECURITY-NETWORK-ACCESS
 * Source: docs/user-stories/as-developer/security/network-access.md
 * Schema: src/domain/models/app/auth/network-access.ts,
 *         src/domain/models/process-env/console-allowed-networks.ts
 *
 * THE CLIENT ADDRESS. A test connects from loopback. A rule that does not
 * allow loopback (`203.0.113.0/24`, TEST-NET-3) therefore stands for "the
 * office network, and the test is outside it", and a rule allowing
 * `127.0.0.0/8` and `::1` stands for "inside". -003 needs two addresses in one
 * test, so it boots a spawned server with `TRUSTED_PROXY_HOPS=1` and names the
 * address in `X-Forwarded-For`; -004 holds that the same header is ignored
 * without that declaration. A header is sent with an explicit `cookie` header
 * on a cookie-less context, because a header passed to `page.request` drops
 * the page's session.
 */

const OFFICE = '203.0.113.0/24'
const OFFICE_ADDRESS = '203.0.113.7'
const CAFE_ADDRESS = '198.51.100.9'
const LOOPBACK = ['127.0.0.0/8', '::1'] as const

const OPERATOR = {
  name: 'Adèle Robert',
  email: 'adele.robert@atelier-marceau.example',
  password: 'Mimosa-Rive-63!',
} as const

const ACCOUNTANT = {
  name: 'Paul Girard',
  email: 'paul.girard@atelier-marceau.example',
  password: 'Registre-Paul-2026!',
} as const

type NetworkRule = {
  readonly allow: readonly string[]
  readonly roles?: readonly string[]
  readonly surfaces?: readonly ('app' | 'api' | 'console')[]
}

/** The workshop's books, with an accountant role and the given network rules. */
const booksApp = (networkAccess: readonly NetworkRule[]) =>
  ({
    name: 'atelier-books',
    auth: {
      strategies: [{ type: 'emailAndPassword' }],
      apiKeys: true,
      roles: [{ name: 'accountant', level: 30 }],
      networkAccess,
    },
    tables: [
      {
        name: 'ledger',
        fields: [{ name: 'entry', type: 'single-line-text' }],
        permissions: { read: ['accountant', 'admin'] },
      },
    ],
    buckets: [
      {
        name: 'receipts',
        permissions: { download: ['accountant', 'admin'], upload: ['accountant', 'admin'] },
      },
    ],
    pages: [
      {
        name: 'home',
        path: '/',
        meta: { lang: 'en-GB', title: 'Books', description: 'The workshop books' },
        components: [{ type: 'text', element: 'h1', content: 'Books' }],
      },
    ],
  }) as const

const LEDGER_URL = '/api/tables/ledger/records'
const RECEIPTS_URL = '/api/buckets/receipts/files'

/** Sign in with a password; returns the answer's status and body. */
const signInAnswer = async (
  request: APIRequestContext,
  email: string,
  password: string,
  headers: Readonly<Record<string, string>> = {}
): Promise<{ readonly status: number; readonly code: unknown; readonly cookie: string }> => {
  const response = await request.post('/api/auth/sign-in/email', {
    data: { email, password },
    headers,
  })
  const body = (await response.json().catch(() => ({}))) as { readonly code?: unknown }
  const cookie = response
    .headersArray()
    .filter((header) => header.name.toLowerCase() === 'set-cookie')
    .map((header) => header.value.split(';')[0])
    .join('; ')
  return { status: response.status(), code: body.code, cookie }
}

/** A request context with an empty cookie jar, on the running server. */
const bareContext = async (page: Page): Promise<APIRequestContext> => {
  await page.goto('/')
  return playwrightRequest.newContext({ baseURL: new URL(page.url()).origin })
}

/** The status and redirect of a console request, without following it. */
const consoleAnswer = async (
  request: APIRequestContext,
  headers: Readonly<Record<string, string>> = {}
): Promise<{ readonly status: number; readonly location: string | null }> => {
  const response = await request.get('/_admin', { maxRedirects: 0, headers })
  return { status: response.status(), location: response.headers()['location'] ?? null }
}

/** A PNG's eight signature bytes and nothing else: what a receipt scan starts with. */
const RECEIPT_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** The subject of the sign-in code email, so the code is read from the right email. */
const CODE_SUBJECT = 'Your Atelier Marceau sign-in code'

/**
 * The books with emailed sign-in codes and the MCP endpoint, whose accountants
 * may only work from the office and from the machine itself (loopback, where
 * the OAuth dance of -008 and -009 runs).
 */
const desktopBooksApp = () => {
  const app = booksApp([{ roles: ['accountant'], allow: [OFFICE, ...LOOPBACK] }])
  return {
    ...app,
    auth: {
      ...app.auth,
      strategies: [{ type: 'emailAndPassword' }, { type: 'magicLink' }],
      emailTemplates: { emailOtp: { subject: CODE_SUBJECT, text: 'Your code is $otp' } },
    },
  } as const
}

/** The env `desktopBooksApp` boots with: one declared proxy, and MCP over OAuth. */
const DESKTOP_ENV = {
  TRUSTED_PROXY_HOPS: '1',
  MCP_ENABLED: 'true',
  MCP_AUTH_STRATEGY: 'oauth2',
} as const

/** The code in the newest sign-in code email to `address` not read before; marks it read. */
const mailedCode = async (
  mailpit: MailpitHelper,
  address: string,
  seen: Set<string>
): Promise<string> => {
  const mail = await mailpit.waitForEmail(
    (e) => e.To[0]?.Address === address && e.Subject === CODE_SUBJECT && !seen.has(e.ID)
  )
  seen.add(mail.ID)
  const code = (mail.Text || mail.HTML).match(/Your code is (\d{6})/)?.[1]
  expect(code, 'the email carries a six-digit code').toBeDefined()
  return code!
}

/**
 * An OAuth access token for `/mcp`, minted for the account signed in on the
 * spec's `request` context: register, authorise with PKCE, exchange the code.
 */
const mintMcpAccessToken = async (
  request: APIRequestContext,
  oauthClient: OAuthTestHelper
): Promise<string> => {
  const redirectUri = 'http://localhost:33418/callback'
  const { client_id } = await oauthClient.registerClient({
    clientName: 'month-end-assistant',
    redirectUris: [redirectUri],
    applicationType: 'native',
    tokenEndpointAuthMethod: 'none',
  })
  const pkce = await generatePkcePair()
  const resource = await discoverMcpResourceIdentifier(request)
  const { code } = await oauthClient.getAuthorizationCodeWithPkce({
    clientId: client_id,
    redirectUri,
    scope: 'openid email profile',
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
  return tokens.access_token
}

/** The subject of the welcome email, so a sign-up's welcome is told from other mail. */
const WELCOME_SUBJECT = 'Welcome to the Atelier Marceau books'

/** The automation every new account sets off, whose runs say whether a sign-up happened. */
const SIGN_UP_AUTOMATION = 'note-new-bookkeeper'

/**
 * Books open to sign-up, whose every account may only work from the office,
 * which greet a new account by email and note each sign-up in the ledger.
 */
const openDeskApp = () => {
  const app = booksApp([{ allow: [OFFICE] }])
  return {
    ...app,
    auth: {
      ...app.auth,
      emailTemplates: {
        welcome: { subject: WELCOME_SUBJECT, text: 'Welcome to the books, $name.' },
      },
    },
    automations: [
      {
        name: SIGN_UP_AUTOMATION,
        trigger: { type: 'auth', events: ['signUp'] },
        actions: [
          {
            name: 'note',
            type: 'record',
            operator: 'create',
            props: {
              table: 'ledger',
              data: { entry: 'New bookkeeper: {{trigger.data.user.email}}' },
            },
          },
        ],
      },
    ],
  } as const
}

/** How many accounts, and how many sign-in credentials, the instance holds. */
const accountCounts = async (
  executeQuery: ExecuteQueryFn
): Promise<{ readonly users: number; readonly credentials: number }> => {
  const users = await executeQuery('SELECT count(*)::int AS n FROM auth."user"')
  const credentials = await executeQuery('SELECT count(*)::int AS n FROM auth."account"')
  return {
    users: (users.rows[0] as { readonly n: number }).n,
    credentials: (credentials.rows[0] as { readonly n: number }).n,
  }
}

/** A `server/discover` call to `/mcp`, with the given extra headers; status and challenge. */
const mcpDiscover = async (
  request: APIRequestContext,
  headers: Readonly<Record<string, string>>
): Promise<{ readonly status: number; readonly challenge: string | null }> => {
  const response = await request.post('/mcp', {
    headers: { ...buildMcpRequestHeaders('server/discover', {}), ...headers },
    data: buildMcpRequestBody(1, 'server/discover', {}),
  })
  return { status: response.status(), challenge: response.headers()['www-authenticate'] ?? null }
}

/** Every OTLP log-record body the operator's collector received, as text. */
const securityEventRecords = (collector: TelemetryCollector): readonly string[] =>
  collector.requests
    .filter((r) => r.path === '/siem/v1/logs')
    .flatMap((r) => {
      const parsed = JSON.parse(r.body) as {
        readonly resourceLogs?: ReadonlyArray<{
          readonly scopeLogs?: ReadonlyArray<{ readonly logRecords?: ReadonlyArray<unknown> }>
        }>
      }
      return (parsed.resourceLogs ?? []).flatMap((resource) =>
        (resource.scopeLogs ?? []).flatMap((scope) => scope.logRecords ?? [])
      )
    })
    .map((record) => JSON.stringify(record))

test.describe('US-SECURITY-NETWORK-ACCESS: IP Allow-Lists', () => {
  test(
    'API-SECURITY-NETWORK-ACCESS-001: an account whose rules leave it no surface from the client address cannot sign in there and is answered as a wrong password is, while an uncovered account signs in',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: books whose administrators may only work from the office
      // network, which the test is outside of
      await startServerWithSchema(booksApp([{ roles: ['admin'], allow: [OFFICE] }]), {
        adminBootstrap: OPERATOR,
      })
      const bare = await bareContext(page)

      // (the answer a wrong password gets, to compare with)
      const wrong = await signInAnswer(bare, OPERATOR.email, 'not-her-password')

      // WHEN: the administrator signs in with her right password from outside
      const outside = await signInAnswer(bare, OPERATOR.email, OPERATOR.password)

      // THEN: she is answered exactly as a wrong password is, and holds no session
      expect(outside.status).toBe(wrong.status)
      expect(outside.code).toBe(wrong.code)
      const session = await bare.get('/api/auth/get-session', {
        headers: outside.cookie === '' ? {} : { cookie: outside.cookie },
      })
      const body = session.status() === 200 ? await session.json() : null
      expect(body?.user ?? null).toBeNull()

      // CONTROL: a member, whom no rule covers, signs in from the same address
      await signUp({
        name: 'Yanis Morel',
        email: 'yanis.morel@atelier-marceau.example',
        password: 'Tilleul-Gare-29!',
      })
      await page.request.post('/api/auth/sign-out')
      const member = await signInAnswer(
        page.request,
        'yanis.morel@atelier-marceau.example',
        'Tilleul-Gare-29!'
      )
      expect(member.status).toBe(200)
      await bare.dispose()
    }
  )

  test(
    'API-SECURITY-NETWORK-ACCESS-002: a rule limited to the console leaves the API open to the same administrator, while her console request is answered as one with no credential',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: books whose administrators may only open the console from the office
      await startServerWithSchema(
        booksApp([{ roles: ['admin'], surfaces: ['console'], allow: [OFFICE] }]),
        { adminBootstrap: OPERATOR }
      )
      await executeQuery(`INSERT INTO ledger (entry) VALUES ('Invoice F-2026-118 paid')`)
      const bare = await bareContext(page)
      const anonymousConsole = await consoleAnswer(bare)

      // WHEN: the administrator signs in from outside the office
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })

      // THEN: the API still answers her
      const ledger = await page.request.get(LEDGER_URL)
      expect(ledger.status()).toBe(200)
      expect(JSON.stringify(await ledger.json())).toContain('Invoice F-2026-118 paid')

      // AND: her console request is answered as a signed-out one is
      expect(anonymousConsole.status).not.toBe(200)
      expect(await consoleAnswer(page.request)).toEqual(anonymousConsole)
      await bare.dispose()
    }
  )

  test(
    'API-SECURITY-NETWORK-ACCESS-003: a session and an API key opened from an allowed network are answered as requests with no credential from another address, and work again from the allowed one',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: books behind one declared reverse proxy, whose accountants may
      // only work from the office network
      await startServerWithSchema(booksApp([{ roles: ['accountant'], allow: [OFFICE] }]), {
        mode: 'spawn',
        env: { TRUSTED_PROXY_HOPS: '1' },
      })
      await executeQuery(`INSERT INTO ledger (entry) VALUES ('Invoice F-2026-118 paid')`)
      const paul = await signUp(ACCOUNTANT)
      await executeQuery(`UPDATE auth."user" SET role = 'accountant' WHERE id = $1`, [paul.user.id])
      await page.request.post('/api/auth/sign-out')
      const bare = await bareContext(page)
      const fromOffice = { 'x-forwarded-for': OFFICE_ADDRESS }
      const fromCafe = { 'x-forwarded-for': CAFE_ADDRESS }

      // Paul signs in at the office and creates a key for the month-end export
      const signedIn = await signInAnswer(bare, ACCOUNTANT.email, ACCOUNTANT.password, fromOffice)
      expect(signedIn.status).toBe(200)
      const cookie = { cookie: signedIn.cookie }
      // (a browser on the app's page names the app's own origin on a cookie-bearing write;
      // behind a declared proxy with no BASE_URL that page is the https form of the host)
      const created = await bare.post('/api/auth/api-key/create', {
        data: { name: 'Month-end export' },
        headers: { ...cookie, ...fromOffice, origin: `https://${new URL(page.url()).host}` },
      })
      expect(created.status()).toBe(200)
      const key = { 'x-api-key': ((await created.json()) as { readonly key: string }).key }
      // (control: both read the ledger from the office)
      expect((await bare.get(LEDGER_URL, { headers: { ...cookie, ...fromOffice } })).status()).toBe(
        200
      )
      expect((await bare.get(LEDGER_URL, { headers: { ...key, ...fromOffice } })).status()).toBe(
        200
      )
      const anonymous = await bare.get(LEDGER_URL, { headers: fromCafe })

      // WHEN: the session cookie and the key are used from a café
      const sessionFromCafe = await bare.get(LEDGER_URL, { headers: { ...cookie, ...fromCafe } })
      const keyFromCafe = await bare.get(LEDGER_URL, { headers: { ...key, ...fromCafe } })

      // THEN: both are answered as the same request with no credential
      expect(sessionFromCafe.status()).toBe(anonymous.status())
      expect(keyFromCafe.status()).toBe(anonymous.status())
      expect(await sessionFromCafe.text()).not.toContain('Invoice F-2026-118')
      expect(await keyFromCafe.text()).not.toContain('Invoice F-2026-118')

      // AND: back at the office, both work again
      expect((await bare.get(LEDGER_URL, { headers: { ...cookie, ...fromOffice } })).status()).toBe(
        200
      )
      expect((await bare.get(LEDGER_URL, { headers: { ...key, ...fromOffice } })).status()).toBe(
        200
      )
      await bare.dispose()
    }
  )

  test(
    'API-SECURITY-NETWORK-ACCESS-004: without a declared reverse proxy, an X-Forwarded-For naming an allowed address does not let a covered account in from elsewhere',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: books whose administrators may only work from the office, served
      // with no reverse proxy declared
      await startServerWithSchema(booksApp([{ roles: ['admin'], allow: [OFFICE] }]), {
        adminBootstrap: OPERATOR,
      })
      const bare = await bareContext(page)
      const wrong = await signInAnswer(bare, OPERATOR.email, 'not-her-password')

      // WHEN: a sign-in from loopback claims to come from the office
      const spoofed = await signInAnswer(bare, OPERATOR.email, OPERATOR.password, {
        'x-forwarded-for': OFFICE_ADDRESS,
      })

      // THEN: the header is not believed; she is answered as a wrong password is
      expect(spoofed.status).toBe(wrong.status)
      expect(spoofed.code).toBe(wrong.code)
      await bare.dispose()

      // CONTROL: once loopback is among her networks, the same sign-in succeeds
      await startServerWithSchema(booksApp([{ roles: ['admin'], allow: [OFFICE, ...LOOPBACK] }]), {
        adminBootstrap: OPERATOR,
        freshDatabase: true,
      })
      const inside = await bareContext(page)
      expect((await signInAnswer(inside, OPERATOR.email, OPERATOR.password)).status).toBe(200)
      await inside.dispose()
    }
  )

  test(
    'API-SECURITY-NETWORK-ACCESS-005: SOVRIUM_CONSOLE_ALLOWED_NETWORKS answers every console request from another address with 404, signed in or not, while the pages and the API keep answering',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: an operator who keeps the console on the office network, and no
      // rule in the app itself
      const app = { ...booksApp([{ roles: ['admin'], allow: ['0.0.0.0/0', '::/0'] }]) }
      await startServerWithSchema(app, {
        mode: 'spawn',
        adminBootstrap: OPERATOR,
        env: { SOVRIUM_CONSOLE_ALLOWED_NETWORKS: OFFICE },
      })
      await executeQuery(`INSERT INTO ledger (entry) VALUES ('Invoice F-2026-118 paid')`)
      const bare = await bareContext(page)

      // WHEN: a visitor and the signed-in administrator open the console from outside
      const anonymous = await consoleAnswer(bare)
      const login = await bare.get('/_admin/login', { maxRedirects: 0 })
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      const operator = await consoleAnswer(page.request)

      // THEN: every console request answers 404
      expect(anonymous.status).toBe(404)
      expect(login.status()).toBe(404)
      expect(operator.status).toBe(404)

      // AND: the app's pages and API keep answering her
      expect((await page.request.get('/')).status()).toBe(200)
      expect((await page.request.get(LEDGER_URL)).status()).toBe(200)
      await bare.dispose()

      // CONTROL: with loopback in the variable, the same console opens to her
      await startServerWithSchema(app, {
        mode: 'spawn',
        adminBootstrap: OPERATOR,
        freshDatabase: true,
        env: { SOVRIUM_CONSOLE_ALLOWED_NETWORKS: [OFFICE, ...LOOPBACK].join(',') },
      })
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      expect((await page.request.get('/_admin')).status()).toBe(200)
    }
  )

  test(
    'API-SECURITY-NETWORK-ACCESS-006: a rule naming a role the app does not have refuses to start naming it, and so does a console network entry that is not a network or a value listing none',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a rule for a role the app does not declare
      // WHEN: the server starts
      const unknownRole = await bootRefusal(
        startServerWithSchema(booksApp([{ roles: ['bookkeeper'], allow: [OFFICE] }]), {
          mode: 'spawn',
        })
      )
      // THEN: it refuses, naming the role
      expect(unknownRole, 'an unknown role should refuse to start').toBeDefined()
      expect(unknownRole).toContain('bookkeeper')

      const valid = booksApp([{ roles: ['accountant'], allow: [OFFICE] }])
      for (const value of ['office-lan', `${OFFICE},203.0.113.7/24`, ' , ']) {
        // GIVEN: an operator who wrote a console network the engine cannot read
        // WHEN: the server starts
        const refusal = await bootRefusal(
          startServerWithSchema(valid, {
            mode: 'spawn',
            env: { SOVRIUM_CONSOLE_ALLOWED_NETWORKS: value },
          })
        )
        // THEN: it refuses, naming the variable
        expect(refusal, `"${value}" should refuse to start`).toBeDefined()
        expect(refusal).toContain('SOVRIUM_CONSOLE_ALLOWED_NETWORKS')
      }

      // CONTROL: a declared role and a readable network start
      const started = await bootRefusal(
        startServerWithSchema(valid, {
          mode: 'spawn',
          env: { SOVRIUM_CONSOLE_ALLOWED_NETWORKS: OFFICE },
        })
      )
      expect(started).toBeUndefined()
    }
  )

  test(
    'API-SECURITY-NETWORK-ACCESS-007: a sign-in with an emailed code from an address that leaves the account no surface opens no session and is answered as a wrong code is, while the same sign-in from an allowed network succeeds',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, executeQuery, mailpit }) => {
      // GIVEN: books behind one declared reverse proxy, whose accountants may
      // only work from the office, and which sign people in with emailed codes
      await startServerWithSchema(desktopBooksApp(), { mode: 'spawn', env: DESKTOP_ENV })
      const paulAddress = mailpit.email('paul')
      const paul = await signUp({ ...ACCOUNTANT, email: paulAddress })
      await executeQuery(`UPDATE auth."user" SET role = 'accountant' WHERE id = $1`, [paul.user.id])
      await page.request.post('/api/auth/sign-out')
      const bare = await bareContext(page)
      const fromCafe = { 'x-forwarded-for': CAFE_ADDRESS }
      const fromOffice = { 'x-forwarded-for': OFFICE_ADDRESS }
      const seen = new Set<string>()
      const askCode = async (headers: Readonly<Record<string, string>>): Promise<string> => {
        const sent = await bare.post('/api/auth/email-otp/send-verification-otp', {
          data: { email: paulAddress, type: 'sign-in' },
          headers,
        })
        expect(sent.status()).toBe(200)
        return mailedCode(mailpit, paulAddress, seen)
      }

      // (the answer a wrong code gets from the café, to compare with)
      const code = await askCode(fromCafe)
      const wrong = await bare.post('/api/auth/sign-in/email-otp', {
        data: { email: paulAddress, otp: code === '000000' ? '111111' : '000000' },
        headers: fromCafe,
      })
      const wrongBody = (await wrong.json().catch(() => ({}))) as { readonly code?: unknown }

      // WHEN: Paul types the right code at the café
      const atCafe = await bare.post('/api/auth/sign-in/email-otp', {
        data: { email: paulAddress, otp: code },
        headers: fromCafe,
      })

      // THEN: he is answered exactly as a wrong code is, and the answer carries
      // neither a session token nor his account
      expect(atCafe.status()).toBe(wrong.status())
      const atCafeText = await atCafe.text()
      expect((JSON.parse(atCafeText || '{}') as { readonly code?: unknown }).code).toBe(
        wrongBody.code
      )
      expect(atCafeText).not.toContain(paulAddress)
      expect(atCafeText).not.toMatch(/"token"/)
      const cookie = atCafe
        .headersArray()
        .filter((header) => header.name.toLowerCase() === 'set-cookie')
        .map((header) => header.value.split(';')[0])
        .join('; ')
      const session = await bare.get('/api/auth/get-session', {
        // read from the office, where a session would be honoured
        headers: { ...fromOffice, cookie },
      })
      const sessionBody = session.status() === 200 ? await session.json() : null
      expect(sessionBody?.user ?? null, 'no session was opened at the café').toBeNull()

      // CONTROL: a fresh code typed at the office signs him in
      const officeCode = await askCode(fromOffice)
      const atOffice = await bare.post('/api/auth/sign-in/email-otp', {
        data: { email: paulAddress, otp: officeCode },
        headers: fromOffice,
      })
      expect(atOffice.status()).toBe(200)
      await bare.dispose()
    }
  )

  test(
    'API-SECURITY-NETWORK-ACCESS-008: the OAuth profile endpoint answers a bearer token used from another address as a request carrying no token, and answers it from an allowed network',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, request, startServerWithSchema, signUp, executeQuery, oauthClient }) => {
      // GIVEN: books whose accountants may only work from the office and the
      // machine itself, and Paul's assistant holding an OAuth token for him
      await startServerWithSchema(desktopBooksApp(), { mode: 'spawn', env: DESKTOP_ENV })
      const paul = await signUp(ACCOUNTANT)
      await executeQuery(`UPDATE auth."user" SET role = 'accountant' WHERE id = $1`, [paul.user.id])
      // (his browser session stays open: the token lives as long as it does)
      const token = await mintMcpAccessToken(request, oauthClient)
      const bare = await bareContext(page)
      const bearer = { authorization: `Bearer ${token}` }
      const fromCafe = { 'x-forwarded-for': CAFE_ADDRESS }
      const fromOffice = { 'x-forwarded-for': OFFICE_ADDRESS }
      const anonymous = await bare.get('/api/auth/oauth2/userinfo', { headers: fromCafe })

      // WHEN: the token asks for Paul's profile from a café
      const atCafe = await bare.get('/api/auth/oauth2/userinfo', {
        headers: { ...bearer, ...fromCafe },
      })

      // THEN: it is answered as the same request with no token, and his
      // address is not in the answer
      expect(atCafe.status()).toBe(anonymous.status())
      expect(await atCafe.text()).not.toContain(ACCOUNTANT.email)

      // CONTROL: from the office the same token reads his profile
      const atOffice = await bare.get('/api/auth/oauth2/userinfo', {
        headers: { ...bearer, ...fromOffice },
      })
      expect(atOffice.status()).toBe(200)
      expect(await atOffice.text()).toContain(ACCOUNTANT.email)
      await bare.dispose()
    }
  )

  test(
    'API-SECURITY-NETWORK-ACCESS-009: an OAuth access token on the MCP endpoint used from another address is answered as the same request carrying no token, and works again from an allowed network',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, request, startServerWithSchema, signUp, executeQuery, oauthClient }) => {
      // GIVEN: books whose accountants may only work from the office and the
      // machine itself, and Paul's assistant holding an MCP token for him
      await startServerWithSchema(desktopBooksApp(), { mode: 'spawn', env: DESKTOP_ENV })
      const paul = await signUp(ACCOUNTANT)
      await executeQuery(`UPDATE auth."user" SET role = 'accountant' WHERE id = $1`, [paul.user.id])
      // (his browser session stays open: the token lives as long as it does)
      const token = await mintMcpAccessToken(request, oauthClient)
      const bare = await bareContext(page)
      const bearer = { authorization: `Bearer ${token}` }
      const fromCafe = { 'x-forwarded-for': CAFE_ADDRESS }
      const fromOffice = { 'x-forwarded-for': OFFICE_ADDRESS }
      const anonymous = await mcpDiscover(bare, fromCafe)

      // WHEN: the assistant calls the MCP endpoint from a café
      const atCafe = await mcpDiscover(bare, { ...bearer, ...fromCafe })

      // THEN: it is answered as the same request with no token: the same
      // status and the same challenge
      expect(anonymous.status).toBe(401)
      expect(atCafe).toEqual(anonymous)

      // AND: from the office the same token works again
      expect((await mcpDiscover(bare, { ...bearer, ...fromOffice })).status).toBe(200)
      await bare.dispose()
    }
  )

  test(
    'API-SECURITY-NETWORK-ACCESS-010: a password longer than the instance accepts gets the same answer for an account the network refuses as for an account no rule covers and for an unknown address',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: books whose administrators may only work from the office, the
      // test outside it, and a member no rule covers
      await startServerWithSchema(booksApp([{ roles: ['admin'], allow: [OFFICE] }]), {
        adminBootstrap: OPERATOR,
      })
      await signUp({
        name: 'Yanis Morel',
        email: 'yanis.morel@atelier-marceau.example',
        password: 'Tilleul-Gare-29!',
      })
      await page.request.post('/api/auth/sign-out')
      const bare = await bareContext(page)
      const overLong = `Mimosa-${'r'.repeat(300)}-63!`

      // WHEN: a password longer than any the instance accepts is sent for each
      const refused = await signInAnswer(bare, OPERATOR.email, overLong)
      const uncovered = await signInAnswer(bare, 'yanis.morel@atelier-marceau.example', overLong)
      const unknown = await signInAnswer(bare, 'nobody@atelier-marceau.example', overLong)

      // THEN: the three answers are the same, so the length check tells
      // nothing about which account the network refuses
      expect(refused.status).toBe(uncovered.status)
      expect(refused.code).toBe(uncovered.code)
      expect(refused.status).toBe(unknown.status)
      expect(refused.code).toBe(unknown.code)
      expect(refused.cookie).toBe('')
      await bare.dispose()
    }
  )

  test(
    'API-SECURITY-NETWORK-ACCESS-011: a session used from another address cannot download a bucket file, whatever its name ends with, and downloads it again from the allowed network',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: books behind one declared reverse proxy, whose accountants may
      // only work from the office, and Paul's scanned receipt in the receipts bucket
      await startServerWithSchema(booksApp([{ roles: ['accountant'], allow: [OFFICE] }]), {
        mode: 'spawn',
        env: { TRUSTED_PROXY_HOPS: '1' },
      })
      const paul = await signUp(ACCOUNTANT)
      await executeQuery(`UPDATE auth."user" SET role = 'accountant' WHERE id = $1`, [paul.user.id])
      await page.request.post('/api/auth/sign-out')
      const bare = await bareContext(page)
      const fromOffice = { 'x-forwarded-for': OFFICE_ADDRESS }
      const fromCafe = { 'x-forwarded-for': CAFE_ADDRESS }
      const signedIn = await signInAnswer(bare, ACCOUNTANT.email, ACCOUNTANT.password, fromOffice)
      expect(signedIn.status).toBe(200)
      const cookie = { cookie: signedIn.cookie }
      const uploaded = await bare.post(RECEIPTS_URL, {
        multipart: {
          file: { name: 'march-receipt.png', mimeType: 'image/png', buffer: RECEIPT_PNG },
          path: 'march-receipt.png',
        },
        headers: { ...cookie, ...fromOffice },
      })
      expect(uploaded.status()).toBe(201)
      const { key } = (await uploaded.json()) as { readonly key: string }
      expect(key).toMatch(/\.png$/)
      const fileUrl = `${RECEIPTS_URL}/${encodeURIComponent(key)}`
      const anonymous = await bare.get(fileUrl, { headers: fromCafe, maxRedirects: 0 })

      // WHEN: his session asks for the receipt from a café
      const atCafe = await bare.get(fileUrl, {
        headers: { ...cookie, ...fromCafe },
        maxRedirects: 0,
      })

      // THEN: it is answered as the same request with no credential, and no
      // byte of the file is served
      expect(atCafe.status()).toBe(anonymous.status())
      expect(atCafe.status()).not.toBe(200)

      // AND: from the office the same session downloads it
      const atOffice = await bare.get(fileUrl, { headers: { ...cookie, ...fromOffice } })
      expect(atOffice.status()).toBe(200)
      expect(Buffer.from(await atOffice.body()).equals(RECEIPT_PNG)).toBe(true)
      await bare.dispose()
    }
  )

  test(
    'API-SECURITY-NETWORK-ACCESS-012: a password sign-up from an address where a new account reaches no surface is refused before anything is made, while the same sign-up from an allowed address signs in',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: books behind one declared reverse proxy, open to sign-up with no
      // confirmation, whose every account may only work from the office, which
      // welcome a new account by email and note each sign-up in the ledger
      await startServerWithSchema(openDeskApp(), {
        mode: 'spawn',
        env: { TRUSTED_PROXY_HOPS: '1' },
      })
      const bare = await bareContext(page)
      const lea = {
        name: 'Léa Fontaine',
        email: mailpit.email('lea'),
        password: 'Grand-Livre-Lea-2026!',
      }
      const before = await accountCounts(executeQuery)

      // WHEN: Léa signs up from a café
      const atCafe = await bare.post('/api/auth/sign-up/email', {
        data: lea,
        headers: { 'x-forwarded-for': CAFE_ADDRESS },
      })

      // THEN: she is refused as a session that could not be opened, with no session
      expect(atCafe.status()).toBe(400)
      expect(((await atCafe.json()) as { readonly code?: unknown }).code).toBe(
        'FAILED_TO_CREATE_SESSION'
      )
      expect(atCafe.headersArray().some((header) => /session_token=[^;]/.test(header.value))).toBe(
        false
      )

      // AND: no account and no credential was made
      expect(await accountCounts(executeQuery)).toEqual(before)

      // WHEN: she signs up again from the office
      const atOffice = await bare.post('/api/auth/sign-up/email', {
        data: lea,
        headers: { 'x-forwarded-for': OFFICE_ADDRESS },
      })

      // THEN: she is signed in
      expect(atOffice.status()).toBe(200)
      const cookie = atOffice
        .headersArray()
        .filter((header) => header.name.toLowerCase() === 'set-cookie')
        .map((header) => header.value.split(';')[0])
        .join('; ')
      const session = await bare.get('/api/auth/get-session', {
        headers: { cookie, 'x-forwarded-for': OFFICE_ADDRESS },
      })
      expect(
        ((await session.json()) as { readonly user?: { readonly email?: string } }).user?.email
      ).toBe(lea.email)

      // AND: the café left nothing behind: her one welcome email and the one
      // sign-up run are the office's
      await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === lea.email && e.Subject === WELCOME_SUBJECT
      )
      await expect
        .poll(async () => (await findAutomationRunsByName(executeQuery, SIGN_UP_AUTOMATION)).length)
        .toBe(1)
      const welcomes = (await mailpit.getEmails()).filter(
        (e) => e.To[0]?.Address === lea.email && e.Subject === WELCOME_SUBJECT
      )
      expect(welcomes).toHaveLength(1)
      expect(await accountCounts(executeQuery)).toEqual({
        users: before.users + 1,
        credentials: before.credentials + 1,
      })
      await bare.dispose()
    }
  )

  test(
    "API-SECURITY-NETWORK-ACCESS-013: an OAuth access token a network rule ignores on the MCP endpoint reaches the operator's security events as a refusal naming the account, the address and the api surface, as an API key ignored the same way does",
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, request, startServerWithSchema, signUp, executeQuery, oauthClient }) => {
      // GIVEN: books whose accountants may only work from the office and the
      // machine itself, whose security events go to the operator's collector
      const collector = await createTelemetryCollector()
      try {
        await startServerWithSchema(desktopBooksApp(), {
          mode: 'spawn',
          env: {
            ...DESKTOP_ENV,
            SOVRIUM_SECURITY_EVENTS_OTLP_ENDPOINT: `${collector.url}/siem/v1/logs`,
          },
        })
        const paul = await signUp(ACCOUNTANT)
        await executeQuery(`UPDATE auth."user" SET role = 'accountant' WHERE id = $1`, [
          paul.user.id,
        ])
        // AND: Paul's assistant holds an MCP token, and his export script an API key
        const token = await mintMcpAccessToken(request, oauthClient)
        const created = await request.post('/api/auth/api-key/create', {
          data: { name: 'Month-end export' },
        })
        expect(created.status()).toBe(200)
        const key = ((await created.json()) as { readonly key: string }).key
        const bare = await bareContext(page)
        const fromCafe = { 'x-forwarded-for': CAFE_ADDRESS }
        const refusals = () =>
          securityEventRecords(collector).filter((record) =>
            record.includes('auth.network.refused')
          )
        expect(refusals()).toEqual([])

        // WHEN: the assistant calls the MCP endpoint from a café, where the rule
        // ignores its token (an assistant running in someone else's cloud is here)
        const atCafe = await mcpDiscover(bare, { authorization: `Bearer ${token}`, ...fromCafe })
        expect(atCafe.status).toBe(401)
        // AND (control): the export script's key is used from the same café
        expect(
          (await bare.get(LEDGER_URL, { headers: { 'x-api-key': key, ...fromCafe } })).status()
        ).not.toBe(200)

        // THEN: the operator receives one refusal for each credential the rule ignored
        await expect.poll(() => refusals().length, { timeout: 15_000 }).toBe(2)
        // AND: each names Paul, the café's address and the api surface
        for (const refusal of refusals()) {
          expect(refusal).toContain(ACCOUNTANT.email)
          expect(refusal).toContain(CAFE_ADDRESS)
          expect(refusal).toContain('api')
        }
        // AND: no event holds the token or the key
        const all = securityEventRecords(collector).join('\n')
        expect(all).not.toContain(token)
        expect(all).not.toContain(key)
        await bare.dispose()
      } finally {
        await collector.close()
      }
    }
  )

  test(
    'API-SECURITY-NETWORK-ACCESS-REGRESSION: credentials open nothing outside the networks their rules allow',
    { tag: ['@regression', '@domain:auth'] },
    async ({
      page,
      request,
      startServerWithSchema,
      signIn,
      signUp,
      executeQuery,
      oauthClient,
      mailpit,
    }) => {
      await test.step('API-SECURITY-NETWORK-ACCESS-006: an unknown role refuses to start', async () => {
        const refusal = await bootRefusal(
          startServerWithSchema(booksApp([{ roles: ['bookkeeper'], allow: [OFFICE] }]), {
            mode: 'spawn',
          })
        )
        expect(refusal).toContain('bookkeeper')
      })

      // One boot serves -001, -004 and -002's API half: admins limited to the office.
      await startServerWithSchema(booksApp([{ roles: ['admin'], allow: [OFFICE] }]), {
        adminBootstrap: OPERATOR,
      })
      const bare = await bareContext(page)
      const wrong = await signInAnswer(bare, OPERATOR.email, 'not-her-password')

      await test.step('API-SECURITY-NETWORK-ACCESS-001: no sign-in from outside', async () => {
        const outside = await signInAnswer(bare, OPERATOR.email, OPERATOR.password)
        expect(outside.status).toBe(wrong.status)
        expect(outside.code).toBe(wrong.code)
      })

      await test.step('API-SECURITY-NETWORK-ACCESS-004: a forged X-Forwarded-For is not believed', async () => {
        const spoofed = await signInAnswer(bare, OPERATOR.email, OPERATOR.password, {
          'x-forwarded-for': OFFICE_ADDRESS,
        })
        expect(spoofed.status).toBe(wrong.status)
      })

      await test.step('API-SECURITY-NETWORK-ACCESS-010: an over-long password gets one answer, refused account or not', async () => {
        const overLong = `Mimosa-${'r'.repeat(300)}-63!`
        const refused = await signInAnswer(bare, OPERATOR.email, overLong)
        const unknown = await signInAnswer(bare, 'nobody@atelier-marceau.example', overLong)
        expect(refused.status).toBe(unknown.status)
        expect(refused.code).toBe(unknown.code)
      })

      await bare.dispose()

      await test.step('API-SECURITY-NETWORK-ACCESS-002: a console-only rule leaves the API open', async () => {
        await startServerWithSchema(
          booksApp([{ roles: ['admin'], surfaces: ['console'], allow: [OFFICE] }]),
          { adminBootstrap: OPERATOR, freshDatabase: true }
        )
        await executeQuery(`INSERT INTO ledger (entry) VALUES ('Invoice F-2026-118 paid')`)
        const anonymousContext = await bareContext(page)
        const anonymousConsole = await consoleAnswer(anonymousContext)
        await anonymousContext.dispose()
        await signIn({ email: OPERATOR.email, password: OPERATOR.password })
        expect((await page.request.get(LEDGER_URL)).status()).toBe(200)
        expect(await consoleAnswer(page.request)).toEqual(anonymousConsole)
      })

      await test.step('API-SECURITY-NETWORK-ACCESS-005: the console network answers 404 from elsewhere', async () => {
        await startServerWithSchema(booksApp([{ allow: ['0.0.0.0/0', '::/0'] }]), {
          mode: 'spawn',
          adminBootstrap: OPERATOR,
          freshDatabase: true,
          env: { SOVRIUM_CONSOLE_ALLOWED_NETWORKS: OFFICE },
        })
        await signIn({ email: OPERATOR.email, password: OPERATOR.password })
        expect((await page.request.get('/_admin')).status()).toBe(404)
        expect((await page.request.get(LEDGER_URL)).status()).toBe(200)
      })

      await test.step('API-SECURITY-NETWORK-ACCESS-003: a session and an API key are ignored from another address behind a declared proxy', async () => {
        await startServerWithSchema(booksApp([{ roles: ['accountant'], allow: [OFFICE] }]), {
          mode: 'spawn',
          freshDatabase: true,
          env: { TRUSTED_PROXY_HOPS: '1' },
        })
        await executeQuery(`INSERT INTO ledger (entry) VALUES ('Invoice F-2026-118 paid')`)
        const accountant = await signUp(ACCOUNTANT)
        await executeQuery(`UPDATE auth."user" SET role = 'accountant' WHERE id = $1`, [
          accountant.user.id,
        ])
        await page.request.post('/api/auth/sign-out')
        const proxied = await bareContext(page)
        const fromOffice = { 'x-forwarded-for': OFFICE_ADDRESS }
        const fromCafe = { 'x-forwarded-for': CAFE_ADDRESS }
        const signedIn = await signInAnswer(
          proxied,
          ACCOUNTANT.email,
          ACCOUNTANT.password,
          fromOffice
        )
        expect(signedIn.status).toBe(200)
        const cookie = { cookie: signedIn.cookie }
        const created = await proxied.post('/api/auth/api-key/create', {
          data: { name: 'Month-end export' },
          headers: { ...cookie, ...fromOffice, origin: `https://${new URL(page.url()).host}` },
        })
        const key = { 'x-api-key': ((await created.json()) as { readonly key: string }).key }
        const anonymous = await proxied.get(LEDGER_URL, { headers: fromCafe })
        for (const credential of [cookie, key]) {
          const fromElsewhere = await proxied.get(LEDGER_URL, {
            headers: { ...credential, ...fromCafe },
          })
          expect(fromElsewhere.status()).toBe(anonymous.status())
          expect(await fromElsewhere.text()).not.toContain('Invoice F-2026-118')
          const back = await proxied.get(LEDGER_URL, { headers: { ...credential, ...fromOffice } })
          expect(back.status()).toBe(200)
        }
        await proxied.dispose()
      })

      await test.step('API-SECURITY-NETWORK-ACCESS-011: a bucket file is not served to a session used from elsewhere', async () => {
        const proxied = await bareContext(page)
        const fromOffice = { 'x-forwarded-for': OFFICE_ADDRESS }
        const fromCafe = { 'x-forwarded-for': CAFE_ADDRESS }
        const signedIn = await signInAnswer(
          proxied,
          ACCOUNTANT.email,
          ACCOUNTANT.password,
          fromOffice
        )
        const cookie = { cookie: signedIn.cookie }
        const uploaded = await proxied.post(RECEIPTS_URL, {
          multipart: {
            file: { name: 'march-receipt.png', mimeType: 'image/png', buffer: RECEIPT_PNG },
            path: 'march-receipt.png',
          },
          headers: { ...cookie, ...fromOffice },
        })
        expect(uploaded.status()).toBe(201)
        const { key } = (await uploaded.json()) as { readonly key: string }
        const fileUrl = `${RECEIPTS_URL}/${encodeURIComponent(key)}`
        const anonymous = await proxied.get(fileUrl, { headers: fromCafe, maxRedirects: 0 })
        const atCafe = await proxied.get(fileUrl, {
          headers: { ...cookie, ...fromCafe },
          maxRedirects: 0,
        })
        expect(atCafe.status()).toBe(anonymous.status())
        expect(
          (await proxied.get(fileUrl, { headers: { ...cookie, ...fromOffice } })).status()
        ).toBe(200)
        await proxied.dispose()
      })

      // -009 mints the token -008 reads the OAuth profile with, on the same boot.
      let assistantBearer: Readonly<Record<string, string>> = {}

      await test.step('API-SECURITY-NETWORK-ACCESS-009: an MCP OAuth token is ignored from elsewhere and works from the office', async () => {
        await startServerWithSchema(desktopBooksApp(), {
          mode: 'spawn',
          freshDatabase: true,
          env: DESKTOP_ENV,
        })
        const accountant = await signUp(ACCOUNTANT)
        await executeQuery(`UPDATE auth."user" SET role = 'accountant' WHERE id = $1`, [
          accountant.user.id,
        ])
        assistantBearer = {
          authorization: `Bearer ${await mintMcpAccessToken(request, oauthClient)}`,
        }
        const proxied = await bareContext(page)
        const bearer = assistantBearer
        const anonymous = await mcpDiscover(proxied, { 'x-forwarded-for': CAFE_ADDRESS })
        expect(await mcpDiscover(proxied, { ...bearer, 'x-forwarded-for': CAFE_ADDRESS })).toEqual(
          anonymous
        )
        expect(
          (await mcpDiscover(proxied, { ...bearer, 'x-forwarded-for': OFFICE_ADDRESS })).status
        ).toBe(200)
        await proxied.dispose()
      })

      await test.step('API-SECURITY-NETWORK-ACCESS-008: the OAuth profile endpoint answers a token used from elsewhere as no token', async () => {
        const proxied = await bareContext(page)
        const fromCafe = { 'x-forwarded-for': CAFE_ADDRESS }
        const anonymous = await proxied.get('/api/auth/oauth2/userinfo', { headers: fromCafe })
        const atCafe = await proxied.get('/api/auth/oauth2/userinfo', {
          headers: { ...assistantBearer, ...fromCafe },
        })
        expect(atCafe.status()).toBe(anonymous.status())
        expect(await atCafe.text()).not.toContain(ACCOUNTANT.email)
        const atOffice = await proxied.get('/api/auth/oauth2/userinfo', {
          headers: { ...assistantBearer, 'x-forwarded-for': OFFICE_ADDRESS },
        })
        expect(atOffice.status()).toBe(200)
        expect(await atOffice.text()).toContain(ACCOUNTANT.email)
        await proxied.dispose()
      })

      await test.step('API-SECURITY-NETWORK-ACCESS-007: an emailed code typed from elsewhere is answered as a wrong code and opens no session', async () => {
        const paulAddress = mailpit.email('paul')
        const paul = await signUp({ ...ACCOUNTANT, email: paulAddress })
        await executeQuery(`UPDATE auth."user" SET role = 'accountant' WHERE id = $1`, [
          paul.user.id,
        ])
        await page.request.post('/api/auth/sign-out')
        const proxied = await bareContext(page)
        const fromCafe = { 'x-forwarded-for': CAFE_ADDRESS }
        const fromOffice = { 'x-forwarded-for': OFFICE_ADDRESS }
        const seen = new Set<string>()
        const askCode = async (headers: Readonly<Record<string, string>>): Promise<string> => {
          await proxied.post('/api/auth/email-otp/send-verification-otp', {
            data: { email: paulAddress, type: 'sign-in' },
            headers,
          })
          return mailedCode(mailpit, paulAddress, seen)
        }
        const code = await askCode(fromCafe)
        const wrong = await proxied.post('/api/auth/sign-in/email-otp', {
          data: { email: paulAddress, otp: code === '000000' ? '111111' : '000000' },
          headers: fromCafe,
        })
        const atCafe = await proxied.post('/api/auth/sign-in/email-otp', {
          data: { email: paulAddress, otp: code },
          headers: fromCafe,
        })
        expect(atCafe.status()).toBe(wrong.status())
        expect(await atCafe.text()).not.toMatch(/"token"/)
        const atOffice = await proxied.post('/api/auth/sign-in/email-otp', {
          data: { email: paulAddress, otp: await askCode(fromOffice) },
          headers: fromOffice,
        })
        expect(atOffice.status()).toBe(200)
        await proxied.dispose()
      })

      await test.step('API-SECURITY-NETWORK-ACCESS-013: an OAuth token a network rule ignores reaches the security events as a refusal, as an API key does, and no event holds either', async () => {
        const collector = await createTelemetryCollector()
        try {
          await startServerWithSchema(desktopBooksApp(), {
            mode: 'spawn',
            freshDatabase: true,
            env: {
              ...DESKTOP_ENV,
              SOVRIUM_SECURITY_EVENTS_OTLP_ENDPOINT: `${collector.url}/siem/v1/logs`,
            },
          })
          const paul = await signUp(ACCOUNTANT)
          await executeQuery(`UPDATE auth."user" SET role = 'accountant' WHERE id = $1`, [
            paul.user.id,
          ])
          const token = await mintMcpAccessToken(request, oauthClient)
          const created = await request.post('/api/auth/api-key/create', {
            data: { name: 'Month-end export' },
          })
          expect(created.status()).toBe(200)
          const key = ((await created.json()) as { readonly key: string }).key
          const bare = await bareContext(page)
          const fromCafe = { 'x-forwarded-for': CAFE_ADDRESS }
          const refusals = () =>
            securityEventRecords(collector).filter((record) =>
              record.includes('auth.network.refused')
            )
          expect(refusals()).toEqual([])
          const atCafe = await mcpDiscover(bare, { authorization: `Bearer ${token}`, ...fromCafe })
          expect(atCafe.status).toBe(401)
          expect(
            (await bare.get(LEDGER_URL, { headers: { 'x-api-key': key, ...fromCafe } })).status()
          ).not.toBe(200)
          await expect.poll(() => refusals().length, { timeout: 15_000 }).toBe(2)
          for (const refusal of refusals()) {
            expect(refusal).toContain(ACCOUNTANT.email)
            expect(refusal).toContain(CAFE_ADDRESS)
            expect(refusal).toContain('api')
          }
          const all = securityEventRecords(collector).join('\n')
          expect(all).not.toContain(token)
          expect(all).not.toContain(key)
          await bare.dispose()
        } finally {
          await collector.close()
        }
      })

      await test.step('API-SECURITY-NETWORK-ACCESS-012: a sign-up from outside makes nothing, and signs in from the office', async () => {
        await startServerWithSchema(openDeskApp(), {
          mode: 'spawn',
          freshDatabase: true,
          env: { TRUSTED_PROXY_HOPS: '1' },
        })
        const proxied = await bareContext(page)
        const lea = {
          name: 'Léa Fontaine',
          email: mailpit.email('lea'),
          password: 'Grand-Livre-Lea-2026!',
        }
        const before = await accountCounts(executeQuery)
        const atCafe = await proxied.post('/api/auth/sign-up/email', {
          data: lea,
          headers: { 'x-forwarded-for': CAFE_ADDRESS },
        })
        expect(atCafe.status()).toBe(400)
        expect(((await atCafe.json()) as { readonly code?: unknown }).code).toBe(
          'FAILED_TO_CREATE_SESSION'
        )
        expect(await accountCounts(executeQuery)).toEqual(before)
        const atOffice = await proxied.post('/api/auth/sign-up/email', {
          data: lea,
          headers: { 'x-forwarded-for': OFFICE_ADDRESS },
        })
        expect(atOffice.status()).toBe(200)
        await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === lea.email && e.Subject === WELCOME_SUBJECT
        )
        await expect
          .poll(
            async () => (await findAutomationRunsByName(executeQuery, SIGN_UP_AUTOMATION)).length
          )
          .toBe(1)
        expect(
          (await mailpit.getEmails()).filter(
            (e) => e.To[0]?.Address === lea.email && e.Subject === WELCOME_SUBJECT
          )
        ).toHaveLength(1)
        await proxied.dispose()
      })
    }
  )
})
