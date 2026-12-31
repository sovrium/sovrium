/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, findAppTokenForConnection } from '@/specs/fixtures'
import { expectRefusedNaming } from '@/specs/helpers/unknown-name'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, APIResponse } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Connection Credential Requests
 *
 * User Story: US-AUTOMATIONS-CONNECTIONS-CREDENTIAL-REQUESTS
 *
 * An agency builds an app for a client whose Google Drive it must read. The
 * agency's admin cannot sign in to the client's Google account, and the client
 * holds no account in the app. Make's credential requests answer this: the
 * admin sends a link, the client authorises the connection once from it, and
 * the app holds the shared token. Here the admin asks for the link through the
 * API, and the client follows it from a browser with no session at all.
 */

/** The agency's app for its client: one app-scoped drive, one personal calendar. */
const clientPortalApp = (mock: {
  getApiUrl(path: string): string
  getAuthorizationUrl(): string
  getTokenUrl(): string
}) => ({
  name: 'client-portal',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  connections: [
    {
      name: 'client-drive',
      type: 'oauth2' as const,
      baseUrl: mock.getApiUrl(''),
      props: {
        clientId: 'client-drive-client',
        clientSecret: 'client-drive-secret',
        authorizationUrl: mock.getAuthorizationUrl(),
        tokenUrl: mock.getTokenUrl(),
        scopes: ['https://www.googleapis.com/auth/drive.readonly'],
        redirectUri: 'http://localhost:3000/api/connections/client-drive/callback',
        scope: 'app' as const,
      },
    },
    {
      name: 'staff-calendar',
      type: 'oauth2' as const,
      baseUrl: mock.getApiUrl(''),
      props: {
        clientId: 'staff-calendar-client',
        clientSecret: 'staff-calendar-secret',
        authorizationUrl: mock.getAuthorizationUrl(),
        tokenUrl: mock.getTokenUrl(),
        scopes: ['https://www.googleapis.com/auth/calendar'],
        redirectUri: 'http://localhost:3000/api/connections/staff-calendar/callback',
        scope: 'user' as const,
      },
    },
  ],
})

/** Ask for a credential request as whoever `request` is signed in as. */
const askForLink = (request: APIRequestContext, connection: string, data: object = {}) =>
  request.post(`/api/connections/${connection}/credential-requests`, { data })

/** The path and query of a link, to open it against the app's own origin. */
const pathOf = (link: string): string => new URL(link).pathname + new URL(link).search

/** The secret a link carries. */
const secretOf = (link: string): string => new URL(link).searchParams.get('request') ?? ''

/** Open a link as `outsider` would, with nothing following its answer. */
const openLink = (outsider: APIRequestContext, link: string, language = 'en-GB,en;q=0.9') =>
  outsider.get(pathOf(link), { maxRedirects: 0, headers: { 'Accept-Language': language } })

/**
 * Open a link and press the button of the page it shows: answers the button's
 * response, a `200` page moving on to the provider's consent when the link works.
 */
async function pressLinkButton(outsider: APIRequestContext, link: string) {
  const page = await openLink(outsider, link)
  expect(page.status()).toBe(200)
  return outsider.post(new URL(link).pathname, {
    form: { request: secretOf(link) },
    maxRedirects: 0,
  })
}

/** The provider address the page answering the button moves the browser on to. */
async function providerAddressOf(pressed: APIResponse): Promise<string> {
  const href = /<a [^>]*href="([^"]*)"/.exec(await pressed.text())?.[1] ?? ''
  return href
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')
}

/**
 * Open a link, press its button and consent at the provider: answers the
 * callback address the provider sends the browser back to, not yet visited.
 */
async function consentFromLink(outsider: APIRequestContext, link: string): Promise<string> {
  const started = await pressLinkButton(outsider, link)
  expect(started.status()).toBe(200)
  const consent = await outsider.get(await providerAddressOf(started), { maxRedirects: 0 })
  expect(consent.status()).toBe(302)
  const callback = new URL(consent.headers()['location'] ?? '')
  return callback.pathname + callback.search
}

/**
 * Follow a credential request link as someone with no session: the page, its
 * button, the provider's consent, and the callback. Answers the callback's response.
 */
async function authoriseFromLink(outsider: APIRequestContext, link: string) {
  return outsider.get(await consentFromLink(outsider, link), { maxRedirects: 0 })
}

/** Whether the connection holds a shared token now. */
const isConnected = async (executeQuery: ExecuteQueryFn): Promise<boolean> =>
  (await findAppTokenForConnection(executeQuery, 'client-drive')) !== undefined

/** The words every page of an unusable link shows, in English and in French. */
const NO_LONGER_WORKS = { en: 'This link no longer works', fr: 'Ce lien ne fonctionne plus' }

/** Expect an answer to be one of the link's pages: HTML, never a JSON envelope. */
async function expectLinkPage(
  response: Awaited<ReturnType<APIRequestContext['get']>>,
  status: number,
  words: string
): Promise<void> {
  expect(response.status()).toBe(status)
  expect(response.headers()['content-type']).toContain('text/html')
  expect(response.headers()['cache-control']).toContain('no-store')
  const body = await response.text()
  expect(body.trimStart().startsWith('{')).toBe(false)
  expect(body).toContain(words)
}

/** An ID token the provider answers beside the access token, naming its account. */
const idTokenFor = (email: string): string =>
  [
    Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url'),
    Buffer.from(JSON.stringify({ sub: 'client-4411', email })).toString('base64url'),
    '',
  ].join('.')

/** Make the signed-in account read-only in the console (no route grants a console tier). */
const demoteToReadOnly = (executeQuery: ExecuteQueryFn, email: string) =>
  executeQuery(`UPDATE auth."user" SET role = 'admin-viewer' WHERE email = $1`, [email])

/** One entry of the admin audit trail, as `GET /api/admin/audit-log` lists it. */
interface AuditItem {
  readonly action: string
  readonly resource: { readonly id: string }
  readonly metadata?: Readonly<Record<string, unknown>>
}

/** The credential request entries of the audit trail, read as the signed-in admin. */
async function credentialRequestEntries(request: APIRequestContext): Promise<readonly AuditItem[]> {
  const response = await request.get('/api/admin/audit-log?resourceType=connection')
  expect(response.status()).toBe(200)
  const { items } = (await response.json()) as { items: readonly AuditItem[] }
  return items.filter((item) => item.action.startsWith('connection.credential_request.'))
}

/** -175: a name the route does not know makes no link and ends none; expiresIn bounds the link. */
const expectUnknownNameMakesNoLink = async (
  request: APIRequestContext,
  client: APIRequestContext
): Promise<void> => {
  const sent = (await (await askForLink(request, 'client-drive')).json()) as { url: string }

  // WHEN: he asks for a link of one hour under a name the route does not know
  for (const [name, body] of [
    ['expireIn', { expireIn: '1h' }],
    ['expires_in', { expires_in: '1h' }],
    ['ttl', { expiresIn: '1h', ttl: '1h' }],
  ] as const) {
    const refused = await askForLink(request, 'client-drive', body)

    // THEN: 400 naming it, and no link
    await expectRefusedNaming(refused, name)
    expect(await refused.text()).not.toContain('request=')
  }

  // AND: the link the client holds still opens, which a new request would have ended
  expect((await openLink(client, sent.url)).status()).toBe(200)

  // WHEN: he asks for it under the name the route has, then with no body at all
  const bounded = await askForLink(request, 'client-drive', { expiresIn: '1h' })
  const plain = await request.post('/api/connections/client-drive/credential-requests')

  // THEN: the first link lives an hour, the second the three days a link has by default
  const hoursOf = async (answer: APIResponse): Promise<number> => {
    expect(answer.status()).toBe(201)
    const { expiresAt } = (await answer.json()) as { readonly expiresAt: string }
    return Math.round((new Date(expiresAt).getTime() - Date.now()) / 3_600_000)
  }
  expect(await hoursOf(bounded)).toBe(1)
  expect(await hoursOf(plain)).toBe(72)
}

test.describe('US-AUTOMATIONS-CONNECTIONS-CREDENTIAL-REQUESTS: Credential Requests', () => {
  test(
    'APP-AUTOMATION-CONNECTION-121: An admin asks for a credential request on an app-scoped OAuth2 connection and is answered a link once, and someone with no session who follows it and consents connects the app, gaining no session in it',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      playwright,
      startServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: the client portal, whose drive nobody has connected, and its admin signed in
      await startServerWithSchema(clientPortalApp(mockServer))
      await createAuthenticatedAdmin()
      const origin = new URL((await request.get('/api/auth/get-session')).url()).origin

      // WHEN: the admin asks for a link valid two days
      const asked = await askForLink(request, 'client-drive', { expiresIn: '48h' })

      // THEN: the link is answered once, with its expiry, saying nothing is connected yet
      expect(asked.status()).toBe(201)
      const link = (await asked.json()) as {
        url: string
        expiresAt: string
        replacesConnected: boolean
      }
      expect(link.url).toContain('/api/connections/client-drive/authorize')
      expect(link.replacesConnected).toBe(false)
      const hoursLeft = (new Date(link.expiresAt).getTime() - Date.now()) / 3_600_000
      expect(hoursLeft).toBeGreaterThan(47)
      expect(hoursLeft).toBeLessThanOrEqual(48)

      // WHEN: the client, in a browser of her own with no session, follows it and consents
      const client = await playwright.request.newContext({ baseURL: origin })
      const callback = await authoriseFromLink(client, link.url)

      // THEN: the connection holds the shared token
      expect(callback.status()).toBe(200)
      await expect
        .poll(
          async () => (await findAppTokenForConnection(executeQuery, 'client-drive')) !== undefined
        )
        .toBe(true)

      // AND: the client was given no session in the app
      const session = await client.get('/api/auth/get-session')
      expect(await session.text()).toMatch(/^(null)?$/)
      await client.dispose()
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-122: A credential request link works once and only for its connection, and is answered 404 once used, once expired, or on another connection',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      playwright,
      startServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: the client portal and a link its admin asked for
      await startServerWithSchema(clientPortalApp(mockServer))
      await createAuthenticatedAdmin()
      const origin = new URL((await request.get('/api/auth/get-session')).url()).origin
      const first = ((await (await askForLink(request, 'client-drive')).json()) as { url: string })
        .url
      const client = await playwright.request.newContext({ baseURL: origin })

      // WHEN: the first link is used, then opened again
      expect((await authoriseFromLink(client, first)).status()).toBe(200)
      // AND: a second link is asked for once the first is used (asking for a
      // link revokes the connection's earlier UNUSED ones)
      const second = (await (await askForLink(request, 'client-drive')).json()) as {
        id: string
        url: string
      }
      const reused = await client.get(new URL(first).pathname + new URL(first).search, {
        maxRedirects: 0,
      })

      // THEN: the second opening is answered as if the link never existed
      expect(reused.status()).toBe(404)

      // WHEN: the second link's request is carried to another connection's address
      const token = new URL(second.url).searchParams.get('request') ?? ''
      const elsewhere = await client.get(
        `/api/connections/staff-calendar/authorize?request=${encodeURIComponent(token)}`,
        { maxRedirects: 0 }
      )

      // THEN: it is refused there
      expect(elsewhere.status()).toBe(404)

      // WHEN: the second link expires before it is used
      await executeQuery(
        `UPDATE system.connection_credential_requests SET expires_at = now() - interval '1 minute' WHERE id = $1`,
        [second.id]
      )
      const expired = await client.get(new URL(second.url).pathname + new URL(second.url).search, {
        maxRedirects: 0,
      })

      // THEN: it is answered 404 too
      expect(expired.status()).toBe(404)
      await client.dispose()
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-123: Only an admin may ask for a credential request, only on an app-scoped OAuth2 connection and for one hour to seven days, and the link is never stored in a form that can be read back',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: the client portal, a member of the agency and its admin
      await startServerWithSchema(clientPortalApp(mockServer))
      const anonymous = await askForLink(request, 'client-drive')
      await createAuthenticatedMember({ email: 'nadia@agency.test', name: 'Nadia Benali' })
      await signIn({ email: 'nadia@agency.test', password: 'TestPassword123!' })

      // WHEN: the member asks for a link
      const fromMember = await askForLink(request, 'client-drive')

      // THEN: she, like a caller with no session, is answered as if nothing existed
      expect(anonymous.status()).toBe(404)
      expect(fromMember.status()).toBe(404)

      // WHEN: the admin asks for a personal connection's link, one that lasts
      // eight days, then a valid one
      await createAuthenticatedAdmin()
      const personal = await askForLink(request, 'staff-calendar')
      const tooLong = await askForLink(request, 'client-drive', { expiresIn: '8d' })
      const valid = await askForLink(request, 'client-drive')

      // THEN: a personal connection has no credential request, an eight-day
      // link is refused naming the bound, and the valid one is answered
      expect(personal.status()).toBe(404)
      expect(tooLong.status()).toBe(400)
      expect(await tooLong.text()).toContain('expiresIn')
      expect(valid.status()).toBe(201)

      // AND: the stored request holds nothing of the link's secret
      const token = new URL(((await valid.json()) as { url: string }).url).searchParams.get(
        'request'
      )
      expect(token?.length ?? 0).toBeGreaterThanOrEqual(32)
      const rows = await executeQuery('SELECT * FROM system.connection_credential_requests')
      expect(rows.rows).toHaveLength(1)
      expect(JSON.stringify(rows.rows)).not.toContain(token ?? '')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-124: A read-only admin, and an admin who signed in without the passkey the app requires for admins, are answered 404 when they ask for a credential request, while an admin who may edit operations is answered the link',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signUp,
      signIn,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: the client portal, and the agency's bookkeeper, who reads the
      // console without changing anything in it
      await startServerWithSchema(clientPortalApp(mockServer))
      const bookkeeper = {
        email: 'yasmine.haddad@agency.test',
        password: 'Ledger-Quai-48!',
        name: 'Yasmine Haddad',
      }
      await signUp(bookkeeper)
      await demoteToReadOnly(executeQuery, bookkeeper.email)
      await signIn({ email: bookkeeper.email, password: bookkeeper.password })

      // WHEN: the bookkeeper asks for a link to the client's drive
      const fromBookkeeper = await askForLink(request, 'client-drive')

      // THEN: she is answered as if the connection did not exist
      expect(fromBookkeeper.status()).toBe(404)
      expect(
        await executeQuery('SELECT id FROM system.connection_credential_requests')
      ).toMatchObject({ rows: [] })

      // WHEN: the agency's admin, who may edit operations, asks
      await createAuthenticatedAdmin()
      const fromAdmin = await askForLink(request, 'client-drive')

      // THEN: she is answered the link
      expect(fromAdmin.status()).toBe(201)

      // GIVEN: the same portal requiring a passkey of its admins, and its
      // admin signed in with her password
      const guarded = clientPortalApp(mockServer)
      await startServerWithSchema(
        {
          ...guarded,
          auth: { ...guarded.auth, passkeys: { requireForAdmin: true } },
        },
        { freshDatabase: true }
      )
      await createAuthenticatedAdmin()

      // WHEN: she asks for a link
      const withoutPasskey = await askForLink(request, 'client-drive')

      // THEN: she is answered 404 until she signs in with her passkey
      expect(withoutPasskey.status()).toBe(404)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-125: Opening a credential request link shows a page naming the app and the connection and uses nothing up, so a link fetched twice, or whose consent was abandoned, still connects the app from its button',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      playwright,
      startServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: a link the admin sent to her client by email
      await startServerWithSchema(clientPortalApp(mockServer))
      await createAuthenticatedAdmin()
      const origin = new URL((await request.get('/api/auth/get-session')).url()).origin
      const link = ((await (await askForLink(request, 'client-drive')).json()) as { url: string })
        .url
      const scanner = await playwright.request.newContext({ baseURL: origin })
      const client = await playwright.request.newContext({ baseURL: origin })

      // WHEN: the mail provider's scanner fetches the link, then the client opens it
      const scanned = await openLink(scanner, link)
      const opened = await openLink(client, link)

      // THEN: both see the same page, naming the app and the connection, with
      // a button posting to the connection, kept out of caches, referrers and indexes
      for (const page of [scanned, opened]) {
        expect(page.status()).toBe(200)
        expect(page.headers()['content-type']).toContain('text/html')
        expect(page.headers()['cache-control']).toContain('no-store')
        expect(page.headers()['referrer-policy']).toBe('no-referrer')
        expect(page.headers()['x-robots-tag']).toContain('noindex')
        const body = await page.text()
        expect(body).toContain('client-portal')
        expect(body).toContain('client-drive')
        expect(body).toMatch(/<form[^>]*method="post"/i)
      }

      // AND: nothing was used up
      const unused = await executeQuery('SELECT used_at FROM system.connection_credential_requests')
      expect(unused.rows).toEqual([{ used_at: null }])

      // WHEN: the client presses the button, reaches the provider and closes the
      // window there without consenting
      const abandoned = await pressLinkButton(client, link)
      expect(abandoned.status()).toBe(200)
      expect(await providerAddressOf(abandoned)).toContain(
        new URL(mockServer.getAuthorizationUrl()).host
      )

      // THEN: the connection is unchanged, and the link still works: opened
      // again the next morning, it connects the app
      expect(await isConnected(executeQuery)).toBe(false)
      expect((await authoriseFromLink(client, link)).status()).toBe(200)
      await expect.poll(() => isConnected(executeQuery)).toBe(true)
      await scanner.dispose()
      await client.dispose()
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-126: The provider address a credential request link leads to completes only in the browser that pressed its button, and stays usable there after another browser presented it',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      playwright,
      startServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: the client pressed the link's button and consented, and the
      // address the provider sends her back to was copied to someone else
      await startServerWithSchema(clientPortalApp(mockServer))
      await createAuthenticatedAdmin()
      const origin = new URL((await request.get('/api/auth/get-session')).url()).origin
      const link = ((await (await askForLink(request, 'client-drive')).json()) as { url: string })
        .url
      const client = await playwright.request.newContext({ baseURL: origin })

      const stranger = await playwright.request.newContext({ baseURL: origin })
      const callback = await consentFromLink(client, link)

      // WHEN: the other person's browser presents it first
      const elsewhere = await stranger.get(callback, {
        maxRedirects: 0,
        headers: { 'Accept-Language': 'en-GB' },
      })

      // THEN: it is told the authorisation could not be completed, and nothing is connected
      await expectLinkPage(elsewhere, 400, 'The authorisation could not be completed')
      expect(await isConnected(executeQuery)).toBe(false)

      // WHEN: the client's own browser presents it
      const completed = await client.get(callback, { maxRedirects: 0 })

      // THEN: the connection is authorised there
      await expectLinkPage(completed, 200, 'Connection authorised')
      await expect.poll(() => isConnected(executeQuery)).toBe(true)
      await stranger.dispose()
      await client.dispose()
    }
  )

  test(
    "APP-AUTOMATION-CONNECTION-127: A used, expired or unknown credential request link shows one page in the browser's language, English or French, answered 404 and never as a JSON error",
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      playwright,
      startServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: one link already used, one past its expiry, and an address no
      // link ever had
      await startServerWithSchema(clientPortalApp(mockServer))
      await createAuthenticatedAdmin()
      const origin = new URL((await request.get('/api/auth/get-session')).url()).origin
      const used = ((await (await askForLink(request, 'client-drive')).json()) as { url: string })
        .url
      const client = await playwright.request.newContext({ baseURL: origin })
      expect((await authoriseFromLink(client, used)).status()).toBe(200)
      const late = (await (await askForLink(request, 'client-drive')).json()) as {
        id: string
        url: string
      }
      await executeQuery(
        `UPDATE system.connection_credential_requests SET expires_at = now() - interval '1 minute' WHERE id = $1`,
        [late.id]
      )
      const unknown = `${origin}/api/connections/client-drive/authorize?request=${'Q'.repeat(43)}`

      // WHEN: each is opened from an English browser
      // THEN: each shows the same page, answered 404
      for (const link of [used, late.url, unknown]) {
        await expectLinkPage(await openLink(client, link), 404, NO_LONGER_WORKS.en)
      }

      // WHEN: the used link is opened from a browser preferring French
      const inFrench = await openLink(client, used, 'fr-FR,fr;q=0.9,en;q=0.5')

      // THEN: the same page speaks French
      await expectLinkPage(inFrench, 404, NO_LONGER_WORKS.fr)
      await client.dispose()
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-128: A completed credential request leaves an audit entry naming the request, the admin who asked, whether a token was replaced and the provider account that now backs the connection, and opening the link leaves none',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      playwright,
      startServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: a drive the agency connected with a placeholder account, whose
      // provider names the account in an ID token beside each access token
      await startServerWithSchema(clientPortalApp(mockServer))
      const admin = await createAuthenticatedAdmin()
      const origin = new URL((await request.get('/api/auth/get-session')).url()).origin
      const authorize = await request.get('/api/connections/client-drive/authorize', {
        maxRedirects: 0,
      })
      const consent = await request.get(authorize.headers()['location'] ?? '', {
        maxRedirects: 0,
      })
      const back = new URL(consent.headers()['location'] ?? '')
      await request.get(back.pathname + back.search, { maxRedirects: 0 })
      await expect.poll(() => isConnected(executeQuery)).toBe(true)
      await mockServer.seedTokenResponseFields({
        id_token: idTokenFor('clara.dupont@client.example'),
      })

      // WHEN: the admin sends the client a link, which is opened twice before
      // she authorises the drive with her own account
      const asked = (await (await askForLink(request, 'client-drive')).json()) as {
        id: string
        url: string
        replacesConnected: boolean
      }
      expect(asked.replacesConnected).toBe(true)
      const client = await playwright.request.newContext({ baseURL: origin })
      await openLink(client, asked.url)
      await openLink(client, asked.url)
      const entriesAfterOpening = await credentialRequestEntries(request)
      expect((await authoriseFromLink(client, asked.url)).status()).toBe(200)

      // THEN: opening the link wrote nothing to the audit trail
      expect(entriesAfterOpening.map((entry) => entry.action)).toEqual([
        'connection.credential_request.created',
      ])

      // AND: completing it wrote one entry naming the request, the admin who
      // asked, the replaced token and the client's account
      await expect
        .poll(async () =>
          (await credentialRequestEntries(request)).filter(
            (entry) => entry.action === 'connection.credential_request.completed'
          )
        )
        .toMatchObject([
          {
            resource: { id: 'client-drive' },
            metadata: {
              requestId: asked.id,
              askedBy: admin.user.id,
              replaced: true,
              account: 'clara.dupont@client.example',
            },
          },
        ])

      // AND: no entry says the link was merely opened
      expect((await credentialRequestEntries(request)).map((entry) => entry.action).sort()).toEqual(
        ['connection.credential_request.completed', 'connection.credential_request.created']
      )
      await client.dispose()
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-129: Asking for a new credential request link makes the earlier unused one stop working, and a link stops working once the admin who asked for it is demoted to read-only',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      playwright,
      startServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: the admin sent a link, then a second one after a typo in her email
      await startServerWithSchema(clientPortalApp(mockServer))
      await createAuthenticatedAdmin({ email: 'oriane.blanc@agency.test' })
      const origin = new URL((await request.get('/api/auth/get-session')).url()).origin
      const first = ((await (await askForLink(request, 'client-drive')).json()) as { url: string })
        .url
      const second = ((await (await askForLink(request, 'client-drive')).json()) as { url: string })
        .url
      const client = await playwright.request.newContext({ baseURL: origin })

      // WHEN: the first link is opened
      // THEN: it no longer works, while the second still does
      await expectLinkPage(await openLink(client, first), 404, NO_LONGER_WORKS.en)
      const pressed = await pressLinkButton(client, second)
      expect(pressed.status()).toBe(200)
      expect(await providerAddressOf(pressed)).toContain(
        new URL(mockServer.getAuthorizationUrl()).host
      )

      // WHEN: the admin who asked is made read-only before the client consents
      await demoteToReadOnly(executeQuery, 'oriane.blanc@agency.test')

      // THEN: the second link no longer works either, and nothing is connected
      await expectLinkPage(await openLink(client, second), 404, NO_LONGER_WORKS.en)
      expect(await isConnected(executeQuery)).toBe(false)
      await client.dispose()
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-130: A consent refused at the provider shows the cancelled page, not an error envelope, connects nothing and leaves the link usable',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      playwright,
      startServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: the client pressed the link's button and reached the provider
      await startServerWithSchema(clientPortalApp(mockServer))
      await createAuthenticatedAdmin()
      const origin = new URL((await request.get('/api/auth/get-session')).url()).origin
      const link = ((await (await askForLink(request, 'client-drive')).json()) as { url: string })
        .url
      const client = await playwright.request.newContext({ baseURL: origin })
      const started = await pressLinkButton(client, link)
      const state = new URL(await providerAddressOf(started)).searchParams.get('state') ?? ''

      // WHEN: she refuses, and the provider sends her back with an error
      const refused = await client.get(
        `/api/connections/client-drive/callback?error=access_denied&state=${encodeURIComponent(state)}`,
        { maxRedirects: 0, headers: { 'Accept-Language': 'en-GB' } }
      )

      // THEN: she sees the cancelled page, and nothing is connected
      expect(refused.status()).toBeLessThan(500)
      await expectLinkPage(refused, refused.status(), 'Authorisation cancelled')
      expect(await refused.text()).not.toContain('access_denied')
      expect(await isConnected(executeQuery)).toBe(false)

      // WHEN: she changes her mind and opens the link again
      const retried = await authoriseFromLink(client, link)

      // THEN: the link still works and connects the app
      expect(retried.status()).toBe(200)
      await expect.poll(() => isConnected(executeQuery)).toBe(true)
      await client.dispose()
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-175: A credential request whose body holds a name the route does not know is refused with 400 naming it, makes no link and leaves the earlier one working, and expiresIn bounds the link',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      playwright,
      startServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: the client portal, and a link its admin already sent to the client
      await startServerWithSchema(clientPortalApp(mockServer))
      await createAuthenticatedAdmin()
      const origin = new URL((await request.get('/api/auth/get-session')).url()).origin
      const client = await playwright.request.newContext({ baseURL: origin })
      // WHEN: a request holds a name the route does not know
      // THEN: it is refused and changes nothing (in a helper, which the regression walks too)
      await expectUnknownNameMakesNoLink(request, client)
      await client.dispose()
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-CREDENTIAL-REQUESTS-REGRESSION: an admin sends a link from which a client connects the app in her own browser, once, and nobody else can ask for one',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      playwright,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signUp,
      signIn,
      mockServer,
      executeQuery,
      page,
    }) => {
      // One boot serves every step but the passkey one: the client portal
      await startServerWithSchema(clientPortalApp(mockServer))

      await test.step('APP-AUTOMATION-CONNECTION-123: a caller with no session cannot ask for a link', async () => {
        expect((await askForLink(request, 'client-drive')).status()).toBe(404)
      })

      await test.step('APP-AUTOMATION-CONNECTION-124: a read-only admin cannot ask for a link', async () => {
        await signUp({
          email: 'yasmine.haddad@agency.test',
          password: 'Ledger-Quai-48!',
          name: 'Yasmine Haddad',
        })
        await demoteToReadOnly(executeQuery, 'yasmine.haddad@agency.test')
        await signIn({ email: 'yasmine.haddad@agency.test', password: 'Ledger-Quai-48!' })
        expect((await askForLink(request, 'client-drive')).status()).toBe(404)
      })

      const admin = await createAuthenticatedAdmin({ email: 'oriane.blanc@agency.test' })
      const origin = new URL((await request.get('/api/auth/get-session')).url()).origin
      const client = await playwright.request.newContext({ baseURL: origin })
      const stranger = await playwright.request.newContext({ baseURL: origin })

      await test.step('APP-AUTOMATION-CONNECTION-175: a name the route does not know makes no link, and the earlier one works', async () => {
        await expectUnknownNameMakesNoLink(request, client)
      })

      const stale = ((await (await askForLink(request, 'client-drive')).json()) as { url: string })
        .url
      await mockServer.seedTokenResponseFields({
        id_token: idTokenFor('clara.dupont@client.example'),
      })
      const asked = (await (await askForLink(request, 'client-drive')).json()) as {
        id: string
        url: string
      }

      await test.step('APP-AUTOMATION-CONNECTION-129: a newer link makes the earlier one stop working', async () => {
        await expectLinkPage(await openLink(client, stale), 404, NO_LONGER_WORKS.en)
      })

      await test.step('APP-AUTOMATION-CONNECTION-125: opening the link uses nothing up', async () => {
        await openLink(stranger, asked.url)
        expect((await openLink(client, asked.url)).status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-CONNECTION-125: in a browser, pressing the button arrives at the provider', async () => {
        const provider = new URL(mockServer.getAuthorizationUrl())
        const atProvider = `${provider.origin}${provider.pathname}`
        await page.route(`${atProvider}**`, (route) =>
          route.fulfill({ status: 200, contentType: 'text/html', body: '<p>Provider consent</p>' })
        )
        await page.goto(pathOf(asked.url))
        await page.getByRole('button', { name: 'Continue' }).click()
        await expect(page).toHaveURL((url) => url.href.startsWith(atProvider), { timeout: 10_000 })
        expect(new URL(page.url()).searchParams.get('state')).toMatch(/.+/)
        await expect(page.getByText('Provider consent')).toBeVisible()
      })

      await test.step('APP-AUTOMATION-CONNECTION-130: a consent refused at the provider shows the cancelled page', async () => {
        const started = await pressLinkButton(client, asked.url)
        const state = new URL(await providerAddressOf(started)).searchParams.get('state') ?? ''
        const refused = await client.get(
          `/api/connections/client-drive/callback?error=access_denied&state=${encodeURIComponent(state)}`,
          { maxRedirects: 0 }
        )
        await expectLinkPage(refused, refused.status(), 'Authorisation cancelled')
        expect(await isConnected(executeQuery)).toBe(false)
      })

      const callback = await consentFromLink(client, asked.url)

      await test.step('APP-AUTOMATION-CONNECTION-126: another browser cannot complete the consent', async () => {
        const elsewhere = await stranger.get(callback, { maxRedirects: 0 })
        await expectLinkPage(elsewhere, 400, 'The authorisation could not be completed')
      })

      await test.step('APP-AUTOMATION-CONNECTION-121: the client connects the app from the link', async () => {
        await expectLinkPage(
          await client.get(callback, { maxRedirects: 0 }),
          200,
          'Connection authorised'
        )
        await expect.poll(() => isConnected(executeQuery)).toBe(true)
      })

      await test.step('APP-AUTOMATION-CONNECTION-128: the completion is in the audit trail with the client account', async () => {
        await expect
          .poll(async () =>
            (await credentialRequestEntries(request)).filter(
              (entry) => entry.action === 'connection.credential_request.completed'
            )
          )
          .toMatchObject([
            {
              metadata: {
                requestId: asked.id,
                askedBy: admin.user.id,
                replaced: false,
                account: 'clara.dupont@client.example',
              },
            },
          ])
      })

      await test.step('APP-AUTOMATION-CONNECTION-122 + APP-AUTOMATION-CONNECTION-127: a used link shows the page that it no longer works, in French too', async () => {
        await expectLinkPage(await openLink(client, asked.url), 404, NO_LONGER_WORKS.en)
        await expectLinkPage(await openLink(client, asked.url, 'fr-FR'), 404, NO_LONGER_WORKS.fr)
      })

      await client.dispose()
      await stranger.dispose()

      await test.step('APP-AUTOMATION-CONNECTION-124: an admin without the passkey the app requires cannot ask for a link', async () => {
        const guarded = clientPortalApp(mockServer)
        await startServerWithSchema(
          { ...guarded, auth: { ...guarded.auth, passkeys: { requireForAdmin: true } } },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        expect((await askForLink(request, 'client-drive')).status()).toBe(404)
      })
    }
  )
})
