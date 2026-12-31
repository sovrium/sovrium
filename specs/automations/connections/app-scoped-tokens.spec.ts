/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  test,
  expect,
  decryptToken,
  degradeToPreUpgradeUserToken,
  expireAppTokenForConnection,
  findAppTokenForConnection,
  findConnectionByName,
  countTokensForConnection,
  getLatestRunByName,
} from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for App-Scoped (Operator-Owned) Connection Tokens
 *
 * User Story: US-AUTOMATIONS-CONNECTIONS-APP-SCOPED-TOKENS
 *
 * An operator declares `scope: 'app'` on an OAuth2 connection, clicks Connect
 * once on the Admin Dashboard, consents in the browser — and from then on
 * EVERY automation can use that credential, including the ones that have no
 * user behind them: cron, unauthenticated webhooks, approval-resume.
 *
 * That is what `scope: 'app'` promises in the published contract ("One set of
 * tokens stored for the connection (not per-user) … All automations share the
 * same access token").
 *
 * ── The two failure modes these specs separate ───────────────────────────────
 * `user`-scope keeps its refusal: a per-user credential genuinely cannot be
 * chosen when there is no user, and inventing one would be worse than
 * refusing. `app`-scope never refuses for want of a user — and when it has nothing to
 * inject, must say the operator-facing thing ("not connected") rather than the
 * per-user thing ("no user context"), because those two messages send an
 * operator to two different places.
 *
 * Neither scope ever falls back to the other's token. A member's personal
 * Google account silently writing to the company spreadsheet — or the
 * company's shared credential silently acting as a member — is privilege
 * confusion, not convenience.
 */

/** Shape of the Playwright request fixture that the local helpers need. */
interface SpecRequest {
  get(
    url: string,
    options?: { maxRedirects?: number }
  ): Promise<{ status(): number; headers(): Record<string, string> }>
}

/**
 * Drive the real authorize → consent → callback round-trip against the
 * in-process OAuth mock — the "operator clicks Connect once and consents"
 * step, performed exactly as the Admin Dashboard's connect button performs it.
 *
 * The caller must already be signed in as an admin: an `app`-scoped authorize
 * 404s for everyone else by design.
 */
const connectAsOperator = async (request: SpecRequest, connectionName: string): Promise<void> => {
  const authResp = await request.get(`/api/connections/${connectionName}/authorize`)
  expect(authResp.status()).toBe(302)
  const providerAuthUrl = authResp.headers()['location'] ?? ''

  const consentResp = await request.get(providerAuthUrl, { maxRedirects: 0 })
  expect(consentResp.status()).toBe(302)
  const callbackUrl = consentResp.headers()['location'] ?? ''
  expect(callbackUrl).toContain(`/api/connections/${connectionName}/callback`)

  const parsed = new URL(callbackUrl)
  await request.get(parsed.pathname + parsed.search)
}

test.describe('US-AUTOMATIONS-CONNECTIONS-APP-SCOPED-TOKENS: App-Scoped Connection Tokens', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-AUTOMATION-CONNECTION-101: a cron-triggered automation injects the shared app token',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      test.setTimeout(60_000)

      // GIVEN: An `app`-scoped connection, and an automation on a 2-second
      // cron that calls an upstream API through it. Cron is the canonical
      // no-user trigger — `run-cron-automation.ts` passes `userId: undefined`
      // unconditionally, so there is no actor to key a per-user token on.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'company-drive',
            type: 'oauth2',
            baseUrl: mockServer.getApiUrl(''),
            props: {
              clientId: 'company-drive-client',
              clientSecret: 'company-drive-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['https://www.googleapis.com/auth/drive.file'],
              redirectUri: 'http://localhost:3000/api/connections/company-drive/callback',
              scope: 'app',
            },
          },
        ],
        automations: [
          {
            name: 'nightly-drive-sync',
            trigger: { type: 'cron', expression: '*/2 * * * * *', timezone: 'UTC' },
            actions: [
              {
                name: 'push',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('drive-sync'),
                  method: 'GET',
                  connection: 'company-drive',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // AND: The operator connects it once, in the browser, as themselves.
      await connectAsOperator(request, 'company-drive')

      // WHEN: The scheduler ticks and the automation runs with no actor.
      // POSITIVE CONTROL: a COMPLETED run row must appear. Without a run at
      // all the assertions below would be vacuous — they would be describing
      // an automation that never fired rather than one that fired and refused.
      //
      // Polls for `'completed'` rather than merely "a run exists", mirroring the
      // `.toBe('failed')` poll in APP-AUTOMATION-CONNECTION-104 below. The cron fires every 2s
      // starting at boot, so under parallel load a tick can land BEFORE the operator finishes
      // consenting and record a legitimately-failed pre-connect run; latching onto that one would
      // fail this spec for a reason it is not about. If the shared token were never injected, no
      // run would ever complete and this poll would time out.
      await expect
        .poll(
          async () => {
            const run = await getLatestRunByName(executeQuery, 'nightly-drive-sync').catch(
              () => undefined
            )
            return run?.status
          },
          { timeout: 20_000, intervals: [500] }
        )
        .toBe('completed')

      // THEN: The run completed, and the upstream call carried the shared
      // access token — not a refusal, and not the client_secret.
      const run = await getLatestRunByName(executeQuery, 'nightly-drive-sync')
      expect(run.error ?? '').not.toMatch(/no user context/i)
      expect(run.status).toBe('completed')

      const apiReq = await mockServer.waitForApiRequest((r) => r.path.endsWith('/api/drive-sync'))
      const authHeader = apiReq.headers['authorization'] ?? ''
      expect(authHeader).toMatch(/^Bearer eyJ/)
      expect(authHeader).not.toContain('company-drive-secret')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-102: an unauthenticated webhook injects the shared app token',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      signOut,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: An `app`-scoped connection and a webhook automation with no
      // trigger `auth` block — a third party POSTs to it with no session.
      // `webhook-handler.ts` reads `session?.userId`, so this is the second
      // no-user path, and unlike cron it is reachable by anyone on the
      // internet who knows the URL.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'company-slack',
            type: 'oauth2',
            baseUrl: mockServer.getApiUrl(''),
            props: {
              clientId: 'company-slack-client',
              clientSecret: 'company-slack-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['chat:write'],
              redirectUri: 'http://localhost:3000/api/connections/company-slack/callback',
              scope: 'app',
            },
          },
        ],
        automations: [
          {
            name: 'inbound-alert',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'notify',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('slack-post'),
                  method: 'GET',
                  connection: 'company-slack',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      await connectAsOperator(request, 'company-slack')

      // AND: The operator's session is gone — the caller below is a stranger.
      await signOut()

      // WHEN: An unauthenticated third party fires the webhook.
      const response = await request.post('/api/automations/inbound-alert/webhook', {
        data: { event: 'deploy.finished' },
      })
      // POSITIVE CONTROL: the endpoint accepted an anonymous caller at all.
      // This separates "the webhook turned the stranger away" from "the
      // webhook ran and the connection refused" — only the second is the
      // failure this spec is about.
      expect(response.status()).not.toBe(401)
      expect(response.status()).not.toBe(404)

      // THEN: The run completed on the shared token.
      const run = await getLatestRunByName(executeQuery, 'inbound-alert')
      expect(run.error ?? '').not.toMatch(/no user context/i)
      expect(run.status).toBe('completed')

      const apiReq = await mockServer.waitForApiRequest((r) => r.path.endsWith('/api/slack-post'))
      expect(apiReq.headers['authorization'] ?? '').toMatch(/^Bearer eyJ/)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-103: an unconnected app-scoped connection refuses with "not connected", not "no user context"',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, mockServer, executeQuery }) => {
      // GIVEN: An `app`-scoped connection nobody has connected yet, and no
      // user account at all — so no token row of any kind exists. (The test
      // seeder only ever seeds `scope: 'user'` connections, deliberately: an
      // auto-seeded app token would make every connection look connected.)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'never-connected',
            type: 'oauth2',
            baseUrl: mockServer.getApiUrl(''),
            props: {
              clientId: 'never-connected-client',
              clientSecret: 'never-connected-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'http://localhost:3000/api/connections/never-connected/callback',
              scope: 'app',
            },
          },
        ],
        automations: [
          {
            name: 'unconnected-flow',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'call',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('never-reached'),
                  method: 'GET',
                  connection: 'never-connected',
                },
              },
            ],
          },
        ],
      })

      // WHEN: An unauthenticated webhook fires the automation.
      await request.post('/api/automations/unconnected-flow/webhook', { data: {} })

      // THEN: It fails — POSITIVE CONTROL that the run happened and refused,
      // so the message assertions below are about a real refusal.
      const run = await getLatestRunByName(executeQuery, 'unconnected-flow')
      expect(run.status).toBe('failed')

      // AND: The refusal points the reader at the operator action that fixes
      // it. "no user context" is the WRONG message here: it describes a
      // per-user connection missing its actor, and sends whoever reads it
      // looking for a user who is not the problem. An `app`-scoped connection
      // has exactly one remedy, and it names it.
      const error = JSON.stringify(run.error ?? '')
      expect(error).toMatch(/not connected/i)
      expect(error).toMatch(/administrator/i)
      expect(error).not.toMatch(/no user context/i)

      // AND: Nothing was sent upstream unauthenticated.
      expect(await mockServer.getApiRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-104: a user-scoped connection still refuses a cron trigger with the exact legacy message',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, mockServer, executeQuery }) => {
      test.setTimeout(60_000)

      // GIVEN: A `user`-scoped connection driven by a cron automation.
      //
      // `app` scope works without an actor; `user` scope refuses, always in the same words. A
      // per-user credential cannot be chosen when there is no user; picking someone's token
      // arbitrarily would run the automation under an identity nobody chose.
      //
      // The string is asserted verbatim because it is the observable contract an operator greps
      // for.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'personal-drive',
            type: 'oauth2',
            baseUrl: mockServer.getApiUrl(''),
            props: {
              clientId: 'personal-drive-client',
              clientSecret: 'personal-drive-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['https://www.googleapis.com/auth/drive.file'],
              redirectUri: 'http://localhost:3000/api/connections/personal-drive/callback',
              scope: 'user',
            },
          },
        ],
        automations: [
          {
            name: 'personal-cron',
            trigger: { type: 'cron', expression: '*/2 * * * * *', timezone: 'UTC' },
            actions: [
              {
                name: 'call',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('personal'),
                  method: 'GET',
                  connection: 'personal-drive',
                },
              },
            ],
          },
        ],
      })
      // The admin exists (and the seeder gives THEM a token) precisely so the
      // refusal cannot be explained away as "nobody ever authorized it".
      // There IS a stored user token here; it is simply not this run's to use.
      await createAuthenticatedAdmin()

      // WHEN: The scheduler fires the automation with no actor.
      await expect
        .poll(
          async () => {
            const run = await getLatestRunByName(executeQuery, 'personal-cron').catch(
              () => undefined
            )
            return run?.status
          },
          { timeout: 20_000, intervals: [500] }
        )
        .toBe('failed')

      // THEN: The refusal is byte-for-byte the documented message, naming the connection.
      const run = await getLatestRunByName(executeQuery, 'personal-cron')
      expect(JSON.stringify(run.error ?? '')).toContain(
        'connection personal-drive: no user context (cron/system trigger)'
      )

      // AND: Nothing went out on the wire under someone else's identity.
      expect(await mockServer.getApiRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-105: the shared app token is encrypted at rest under a versioned envelope',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: An `app`-scoped connection the operator connects once.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'encrypted-app-conn',
            type: 'oauth2',
            props: {
              clientId: 'encrypted-app-client',
              clientSecret: 'encrypted-app-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'http://localhost:3000/api/connections/encrypted-app-conn/callback',
              scope: 'app',
            },
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The connect round-trip completes and the token is persisted.
      await connectAsOperator(request, 'encrypted-app-conn')

      // THEN: The shared credential is stored under the same versioned
      // envelope the per-user rows use. A company-wide OAuth credential is
      // strictly more valuable than one person's, so it must not be the one
      // that lands in plaintext.
      const appToken = await findAppTokenForConnection(executeQuery, 'encrypted-app-conn')
      expect(appToken).toBeDefined()

      const conn = await findConnectionByName(executeQuery, 'encrypted-app-conn')
      expect(appToken!.connectionId).toBe(conn!.id)

      expect(appToken!.accessToken).toMatch(/^v\d+:/)
      expect(appToken!.accessToken).not.toMatch(/^eyJ/)
      expect(decryptToken(appToken!.accessToken)).toMatch(/^eyJ/)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-106: concurrent no-actor automations coalesce into ONE refresh of the shared token',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      signOut,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: An `app`-scoped connection, connected, whose shared token is
      // then forced past its expiry so the next injection must refresh.
      //
      // Single-flight matters MORE for app scope than for per-user scope. The
      // existing lock is keyed `(connectionId, userId)`, which for a shared
      // credential collapses to one key for the whole installation: every
      // automation in the app contends on it at once, and providers both
      // rate-limit refreshes and, commonly, invalidate the previous refresh
      // token when they issue a new one. Two concurrent refreshes there do
      // not merely waste a call — they can break the connection.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'shared-refreshing',
            type: 'oauth2',
            baseUrl: mockServer.getApiUrl(''),
            props: {
              clientId: 'shared-refreshing-client',
              clientSecret: 'shared-refreshing-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'http://localhost:3000/api/connections/shared-refreshing/callback',
              scope: 'app',
            },
          },
        ],
        automations: [
          {
            name: 'flow-a',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'callA',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('a'),
                  method: 'GET',
                  connection: 'shared-refreshing',
                },
              },
            ],
          },
          {
            name: 'flow-b',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'callB',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('b'),
                  method: 'GET',
                  connection: 'shared-refreshing',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      await connectAsOperator(request, 'shared-refreshing')

      // PRECONDITION: the shared token really is expired. Asserted rather
      // than assumed — a spec whose token never expired would take the
      // no-refresh path and "exactly one refresh" would pass on zero.
      expect(await expireAppTokenForConnection(executeQuery, 'shared-refreshing')).toBe(true)
      await signOut()

      // WHEN: Two unauthenticated webhooks fire at the same instant.
      await Promise.all([
        request.post('/api/automations/flow-a/webhook', { data: {} }),
        request.post('/api/automations/flow-b/webhook', { data: {} }),
      ])

      // THEN: Both calls got through on a valid token — the positive control
      // that makes the count below meaningful rather than a count of zero.
      await mockServer.waitForApiRequest((r) => r.path.endsWith('/api/a'))
      await mockServer.waitForApiRequest((r) => r.path.endsWith('/api/b'))

      // AND: The provider saw exactly ONE refresh.
      const tokenReqs = await mockServer.getTokenRequests()
      expect(tokenReqs.filter((r) => r.grantType === 'refresh_token')).toHaveLength(1)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-107: a 4xx refresh clears the shared token and the dashboard offers Connect again',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      signIn,
      signOut,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: A connected `app`-scoped connection with an expired shared
      // token, and a provider that will reject the refresh permanently.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'revoked-shared',
            type: 'oauth2',
            baseUrl: mockServer.getApiUrl(''),
            props: {
              clientId: 'revoked-shared-client',
              clientSecret: 'revoked-shared-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'http://localhost:3000/api/connections/revoked-shared/callback',
              scope: 'app',
            },
          },
        ],
        automations: [
          {
            name: 'revoked-flow',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'call',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('revoked'),
                  method: 'GET',
                  connection: 'revoked-shared',
                },
              },
            ],
          },
        ],
      })
      const admin = await createAuthenticatedAdmin()
      await connectAsOperator(request, 'revoked-shared')
      expect(await expireAppTokenForConnection(executeQuery, 'revoked-shared')).toBe(true)

      // AND: The provider has revoked the refresh token (RFC 6749 §5.2 —
      // 400 invalid_grant, terminal by specification).
      await mockServer.seedTokenFailure('refresh_token', 400)
      await signOut()

      // WHEN: A no-actor automation tries to use it.
      await request.post('/api/automations/revoked-flow/webhook', { data: {} })

      // THEN: The dead shared credential is gone rather than retried forever.
      expect(await findAppTokenForConnection(executeQuery, 'revoked-shared')).toBeUndefined()

      // AND: The dashboard tells the operator what to do about it — the row
      // is back to `connect`, not stuck showing a healthy connection whose
      // every automation silently fails.
      await signIn({ email: admin.user.email, password: 'TestPassword123!' })
      const listResp = await request.get('/api/admin/connections')
      expect(listResp.status()).toBe(200)
      const body = (await listResp.json()) as {
        connections: readonly { name: string; tokenCount: number; rowAction: string }[]
      }
      const row = body.connections.find((c) => c.name === 'revoked-shared')
      expect(row).toBeDefined()
      expect(row!.tokenCount).toBe(0)
      expect(row!.rowAction).toBe('connect')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-108: connecting an app-scoped connection writes the shared row and NO per-user row',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: An `app`-scoped connection.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'shared-storage',
            type: 'oauth2',
            props: {
              clientId: 'shared-storage-client',
              clientSecret: 'shared-storage-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'http://localhost:3000/api/connections/shared-storage/callback',
              scope: 'app',
            },
          },
        ],
      })
      const admin = await createAuthenticatedAdmin()

      // WHEN: The operator connects it.
      await connectAsOperator(request, 'shared-storage')

      // THEN: The credential landed in the shared store.
      expect(await findAppTokenForConnection(executeQuery, 'shared-storage')).toBeDefined()

      // AND: NOT in the per-user store keyed to whoever happened to click.
      // This is the load-bearing half. `connection_tokens.user_id` is
      // `ON DELETE cascade`, so a company-wide credential parked under one
      // operator's row disappears the day that operator is offboarded —
      // weeks later, with no breadcrumb connecting the two events.
      expect(await countTokensForConnection(executeQuery, 'shared-storage')).toBe(0)

      // AND: The dashboard still reads the connection as connected — one
      // shared credential counts as one.
      const listResp = await request.get('/api/admin/connections')
      expect(listResp.status()).toBe(200)
      const body = (await listResp.json()) as {
        connections: readonly { name: string; tokenCount: number; rowAction: string }[]
      }
      const row = body.connections.find((c) => c.name === 'shared-storage')
      expect(row).toBeDefined()
      expect(row!.tokenCount).toBe(1)
      // `disconnect`: the OAuth mock issues a 1-hour access token WITH a
      // refresh token, so the app renews it on its own and the connection is
      // healthy. What this line is here to prove is that the SHARED row is
      // counted at all: with `tokenCount === 0` the action would be
      // `connect`, so `disconnect` is only reachable once the app token is
      // seen.
      expect(row!.rowAction).toBe('disconnect')

      // AND: Nothing was written under the operator's id by any other name.
      const stray = await executeQuery(
        `SELECT COUNT(*)::int AS count FROM system.connection_tokens WHERE user_id = $1`,
        [admin.user.id]
      )
      expect(Number(stray.rows[0]?.count ?? 0)).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-109: disconnecting an app-scoped connection stops no-actor automations from using it',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      signOut,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: A connected `app`-scoped connection driving a webhook automation.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'to-disconnect',
            type: 'oauth2',
            baseUrl: mockServer.getApiUrl(''),
            props: {
              clientId: 'to-disconnect-client',
              clientSecret: 'to-disconnect-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'http://localhost:3000/api/connections/to-disconnect/callback',
              scope: 'app',
            },
          },
        ],
        automations: [
          {
            name: 'post-disconnect-flow',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'call',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('after-disconnect'),
                  method: 'GET',
                  connection: 'to-disconnect',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      await connectAsOperator(request, 'to-disconnect')

      // WHEN: The operator disconnects it from the dashboard.
      const conn = await findConnectionByName(executeQuery, 'to-disconnect')
      expect(conn).toBeDefined()
      const disconnectResp = await request.post(`/api/admin/connections/${conn!.id}/disconnect`)
      expect(disconnectResp.status()).toBe(200)

      // THEN: The shared credential is gone from storage.
      expect(await findAppTokenForConnection(executeQuery, 'to-disconnect')).toBeUndefined()

      // AND: A no-actor automation now refuses, and refuses with the
      // operator-facing message — revoking access has to take effect on the
      // cron jobs, which are exactly the callers nobody is watching.
      await signOut()
      await request.post('/api/automations/post-disconnect-flow/webhook', { data: {} })

      const run = await getLatestRunByName(executeQuery, 'post-disconnect-flow')
      expect(run.status).toBe('failed')
      const error = JSON.stringify(run.error ?? '')
      expect(error).toMatch(/not connected/i)
      expect(error).not.toMatch(/no user context/i)
      expect(await mockServer.getApiRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-110: an app-scoped connection authorized BEFORE shared-token storage keeps working after the upgrade',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      signOut,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: An installation whose operator connected this app-scoped connection on a release
      // whose only place to put a token was `connection_tokens`, keyed to the operator's own
      // `user_id`.
      //
      // This is the upgrade hazard, and it is severe precisely because it is
      // silent on both sides: the dashboard reads a token row and renders
      // "connected", while the runtime reads the empty shared store and every
      // automation fails. Nothing in the UI reports the disagreement.
      //
      // It cannot be fixed by a SQL migration either. `scope` lives in app
      // config, not in the database, so a migration cannot tell which of the
      // existing rows belong to app-scoped connections and which are genuine
      // per-user tokens it must not touch. The adoption has to happen where
      // the config is in scope.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'legacy-shared',
            type: 'oauth2',
            baseUrl: mockServer.getApiUrl(''),
            props: {
              clientId: 'legacy-shared-client',
              clientSecret: 'legacy-shared-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'http://localhost:3000/api/connections/legacy-shared/callback',
              scope: 'app',
            },
          },
        ],
        automations: [
          {
            name: 'legacy-flow',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'call',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('legacy'),
                  method: 'GET',
                  connection: 'legacy-shared',
                },
              },
            ],
          },
        ],
      })
      const admin = await createAuthenticatedAdmin()
      await connectAsOperator(request, 'legacy-shared')

      // AND: The stored state is rewritten into the pre-upgrade shape — the
      // ciphertext moved verbatim into the operator's `connection_tokens`
      // row, the shared row absent. PRECONDITION, asserted: if this ever
      // stopped producing the legacy shape the spec would quietly become a
      // duplicate of 102 and stop guarding anything.
      expect(await degradeToPreUpgradeUserToken(executeQuery, 'legacy-shared', admin.user.id)).toBe(
        true
      )
      await signOut()

      // WHEN: A no-actor automation runs on the upgraded build.
      await request.post('/api/automations/legacy-flow/webhook', { data: {} })

      // THEN: The connection still works. An operator who connected before
      // the upgrade must not have to notice, diagnose, and re-consent.
      const run = await getLatestRunByName(executeQuery, 'legacy-flow')
      expect(run.error ?? '').not.toMatch(/no user context/i)
      expect(run.status).toBe('completed')

      const apiReq = await mockServer.waitForApiRequest((r) => r.path.endsWith('/api/legacy'))
      expect(apiReq.headers['authorization'] ?? '').toMatch(/^Bearer eyJ/)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-131: An app-scoped connection is connected, replaced and disconnected only by an admin who may edit operations, with the passkey the app requires for admins, while a read-only admin reads its shared status as connected and is answered 404 elsewhere',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      signUp,
      signIn,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: The company's shared drive, connected by its operations admin
      const sharedDriveApp = {
        name: 'atelier-roux',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        connections: [
          {
            name: 'company-drive',
            type: 'oauth2' as const,
            props: {
              clientId: 'company-drive-client',
              clientSecret: 'company-drive-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['drive.file'],
              redirectUri: 'http://localhost:3000/api/connections/company-drive/callback',
              scope: 'app' as const,
            },
          },
        ],
      }
      await startServerWithSchema(sharedDriveApp)
      await createAuthenticatedAdmin()
      await connectAsOperator(request, 'company-drive')
      expect(await findAppTokenForConnection(executeQuery, 'company-drive')).toBeDefined()

      // AND: The bookkeeper, who reads the console without changing anything in it
      await signUp({
        email: 'paul.mercier@atelier-roux.test',
        password: 'Ledger-Quai-48!',
        name: 'Paul Mercier',
      })
      await executeQuery(`UPDATE auth."user" SET role = 'admin-viewer' WHERE email = $1`, [
        'paul.mercier@atelier-roux.test',
      ])
      await signIn({ email: 'paul.mercier@atelier-roux.test', password: 'Ledger-Quai-48!' })

      // WHEN: The bookkeeper reads the connection's status
      const status = await request.get('/api/connections/company-drive/status')

      // THEN: He reads it, a status being a read, and it is the shared token's
      expect(status.status()).toBe(200)
      expect(((await status.json()) as { connected: boolean }).connected).toBe(true)

      // WHEN: He tries to connect it with another account, then to disconnect it
      const reconnect = await request.get('/api/connections/company-drive/authorize', {
        maxRedirects: 0,
      })
      const disconnect = await request.delete('/api/connections/company-drive/disconnect')

      // THEN: Both are answered as if the connection did not exist, and the
      // shared token is untouched
      expect(reconnect.status()).toBe(404)
      expect(disconnect.status()).toBe(404)
      expect(await findAppTokenForConnection(executeQuery, 'company-drive')).toBeDefined()

      // GIVEN: The same app requiring a passkey of its admins, and its
      // operations admin signed in with her password
      await startServerWithSchema(
        {
          ...sharedDriveApp,
          auth: { ...sharedDriveApp.auth, passkeys: { requireForAdmin: true } },
        },
        { freshDatabase: true }
      )
      await createAuthenticatedAdmin()

      // WHEN: She opens the consent and reads the status
      const withoutPasskey = await request.get('/api/connections/company-drive/authorize', {
        maxRedirects: 0,
      })
      const statusWithoutPasskey = await request.get('/api/connections/company-drive/status')

      // THEN: Both wait for her passkey, answered 404
      expect(withoutPasskey.status()).toBe(404)
      expect(statusWithoutPasskey.status()).toBe(404)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-CONNECTION-APP-SCOPED-TOKENS-REGRESSION: an operator connects a shared connection once and every unattended automation uses it',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      signUp,
      signIn,
      signOut,
      mockServer,
      executeQuery,
    }) => {
      test.setTimeout(90_000)

      // GIVEN: One app-scoped connection, one user-scoped connection to prove
      // the two do not bleed into each other, and unattended automations on
      // both a cron and an unauthenticated webhook.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'shared-conn',
            type: 'oauth2',
            baseUrl: mockServer.getApiUrl(''),
            props: {
              clientId: 'shared-conn-client',
              clientSecret: 'shared-conn-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'http://localhost:3000/api/connections/shared-conn/callback',
              scope: 'app',
            },
          },
          {
            name: 'personal-conn',
            type: 'oauth2',
            baseUrl: mockServer.getApiUrl(''),
            props: {
              clientId: 'personal-conn-client',
              clientSecret: 'personal-conn-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'http://localhost:3000/api/connections/personal-conn/callback',
              scope: 'user',
            },
          },
          // -106 and -107 each need a shared connection of their OWN: one whose
          // token is deliberately expired to force a refresh, and one whose
          // refresh the provider will reject terminally. Both are declared in
          // this same boot — a config may carry as many connections as it needs.
          {
            name: 'shared-refreshing',
            type: 'oauth2',
            baseUrl: mockServer.getApiUrl(''),
            props: {
              clientId: 'shared-refreshing-client',
              clientSecret: 'shared-refreshing-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'http://localhost:3000/api/connections/shared-refreshing/callback',
              scope: 'app',
            },
          },
          {
            name: 'revoked-shared',
            type: 'oauth2',
            baseUrl: mockServer.getApiUrl(''),
            props: {
              clientId: 'revoked-shared-client',
              clientSecret: 'revoked-shared-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'http://localhost:3000/api/connections/revoked-shared/callback',
              scope: 'app',
            },
          },
        ],
        automations: [
          {
            name: 'reg-cron',
            trigger: { type: 'cron', expression: '*/2 * * * * *', timezone: 'UTC' },
            actions: [
              {
                name: 'call',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('reg-cron'),
                  method: 'GET',
                  connection: 'shared-conn',
                },
              },
            ],
          },
          {
            name: 'reg-hook',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'call',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('reg-hook'),
                  method: 'GET',
                  connection: 'shared-conn',
                },
              },
            ],
          },
          {
            name: 'reg-personal-cron',
            trigger: { type: 'cron', expression: '*/2 * * * * *', timezone: 'UTC' },
            actions: [
              {
                name: 'call',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('reg-personal'),
                  method: 'GET',
                  connection: 'personal-conn',
                },
              },
            ],
          },
          {
            name: 'flow-a',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'callA',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('a'),
                  method: 'GET',
                  connection: 'shared-refreshing',
                },
              },
            ],
          },
          {
            name: 'flow-b',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'callB',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('b'),
                  method: 'GET',
                  connection: 'shared-refreshing',
                },
              },
            ],
          },
          {
            name: 'revoked-flow',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'call',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('revoked'),
                  method: 'GET',
                  connection: 'revoked-shared',
                },
              },
            ],
          },
        ],
      })
      const admin = await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-CONNECTION-103: unconnected shared connection refuses with the operator message', async () => {
        await signOut()
        await request.post('/api/automations/reg-hook/webhook', { data: {} })
        const run = await getLatestRunByName(executeQuery, 'reg-hook')
        expect(run.status).toBe('failed')
        const error = JSON.stringify(run.error ?? '')
        expect(error).toMatch(/not connected/i)
        expect(error).not.toMatch(/no user context/i)
        await signIn({ email: admin.user.email, password: 'TestPassword123!' })
      })

      await test.step('APP-AUTOMATION-CONNECTION-108 + APP-AUTOMATION-CONNECTION-105: connecting writes an encrypted shared row and no per-user row', async () => {
        await connectAsOperator(request, 'shared-conn')
        const appToken = await findAppTokenForConnection(executeQuery, 'shared-conn')
        expect(appToken).toBeDefined()
        expect(appToken!.accessToken).toMatch(/^v\d+:/)
        expect(decryptToken(appToken!.accessToken)).toMatch(/^eyJ/)
        expect(await countTokensForConnection(executeQuery, 'shared-conn')).toBe(0)
      })

      await test.step('APP-AUTOMATION-CONNECTION-131: a read-only admin reads the shared status and cannot change the connection', async () => {
        await signUp({
          email: 'paul.mercier@atelier-roux.test',
          password: 'Ledger-Quai-48!',
          name: 'Paul Mercier',
        })
        await executeQuery(`UPDATE auth."user" SET role = 'admin-viewer' WHERE email = $1`, [
          'paul.mercier@atelier-roux.test',
        ])
        await signIn({ email: 'paul.mercier@atelier-roux.test', password: 'Ledger-Quai-48!' })
        const status = await request.get('/api/connections/shared-conn/status')
        expect(status.status()).toBe(200)
        expect(((await status.json()) as { connected: boolean }).connected).toBe(true)
        const reconnect = await request.get('/api/connections/shared-conn/authorize', {
          maxRedirects: 0,
        })
        expect(reconnect.status()).toBe(404)
        expect((await request.delete('/api/connections/shared-conn/disconnect')).status()).toBe(404)
        expect(await findAppTokenForConnection(executeQuery, 'shared-conn')).toBeDefined()
        await signIn({ email: admin.user.email, password: 'TestPassword123!' })
      })

      await test.step('APP-AUTOMATION-CONNECTION-102: an unauthenticated webhook injects the shared token', async () => {
        await signOut()
        await request.post('/api/automations/reg-hook/webhook', { data: {} })
        const apiReq = await mockServer.waitForApiRequest((r) => r.path.endsWith('/api/reg-hook'))
        expect(apiReq.headers['authorization'] ?? '').toMatch(/^Bearer eyJ/)
      })

      await test.step('APP-AUTOMATION-CONNECTION-101: the cron automation injects the shared token', async () => {
        const apiReq = await mockServer.waitForApiRequest((r) => r.path.endsWith('/api/reg-cron'), {
          timeout: 20_000,
        })
        expect(apiReq.headers['authorization'] ?? '').toMatch(/^Bearer eyJ/)
        const run = await getLatestRunByName(executeQuery, 'reg-cron')
        expect(run.error ?? '').not.toMatch(/no user context/i)
      })

      await test.step('APP-AUTOMATION-CONNECTION-104: the user-scoped cron still refuses with the legacy message', async () => {
        const run = await getLatestRunByName(executeQuery, 'reg-personal-cron')
        expect(run.status).toBe('failed')
        expect(JSON.stringify(run.error ?? '')).toContain(
          'connection personal-conn: no user context (cron/system trigger)'
        )
        expect(
          (await mockServer.getApiRequests()).filter((r) => r.path.endsWith('/api/reg-personal'))
        ).toHaveLength(0)
      })

      await test.step('APP-AUTOMATION-CONNECTION-110: a pre-upgrade user-keyed token is still honoured', async () => {
        await signIn({ email: admin.user.email, password: 'TestPassword123!' })
        expect(await degradeToPreUpgradeUserToken(executeQuery, 'shared-conn', admin.user.id)).toBe(
          true
        )
        await signOut()
        await request.post('/api/automations/reg-hook/webhook', { data: {} })
        const run = await getLatestRunByName(executeQuery, 'reg-hook')
        expect(run.error ?? '').not.toMatch(/no user context/i)
        expect(run.status).toBe('completed')
      })

      await test.step('APP-AUTOMATION-CONNECTION-109: disconnect stops the unattended automations', async () => {
        await signIn({ email: admin.user.email, password: 'TestPassword123!' })
        const conn = await findConnectionByName(executeQuery, 'shared-conn')
        const resp = await request.post(`/api/admin/connections/${conn!.id}/disconnect`)
        expect(resp.status()).toBe(200)
        expect(await findAppTokenForConnection(executeQuery, 'shared-conn')).toBeUndefined()

        await signOut()
        await request.post('/api/automations/reg-hook/webhook', { data: {} })
        const run = await getLatestRunByName(executeQuery, 'reg-hook')
        expect(run.status).toBe('failed')
        expect(JSON.stringify(run.error ?? '')).toMatch(/not connected/i)
      })

      await test.step('APP-AUTOMATION-CONNECTION-106: concurrent no-actor automations coalesce into ONE refresh of the shared token', async () => {
        await signIn({ email: admin.user.email, password: 'TestPassword123!' })
        await connectAsOperator(request, 'shared-refreshing')
        // Precondition asserted, not assumed: a token that never expired would
        // take the no-refresh path and "exactly one refresh" would pass on zero.
        expect(await expireAppTokenForConnection(executeQuery, 'shared-refreshing')).toBe(true)
        await signOut()

        // The mock's token log is shared across the whole rollup, so the count
        // is read as a DELTA around this step rather than as an absolute.
        const refreshesBefore = (await mockServer.getTokenRequests()).filter(
          (r) => r.grantType === 'refresh_token'
        ).length

        await Promise.all([
          request.post('/api/automations/flow-a/webhook', { data: {} }),
          request.post('/api/automations/flow-b/webhook', { data: {} }),
        ])

        // Positive control: both calls got through on a valid token, so the
        // delta below is a count of real refreshes rather than a count of zero.
        await mockServer.waitForApiRequest((r) => r.path.endsWith('/api/a'))
        await mockServer.waitForApiRequest((r) => r.path.endsWith('/api/b'))

        const refreshesAfter = (await mockServer.getTokenRequests()).filter(
          (r) => r.grantType === 'refresh_token'
        ).length
        expect(refreshesAfter - refreshesBefore).toBe(1)
      })

      // LAST: this step tells the mock to reject every later refresh, so
      // nothing after it could refresh a token.
      await test.step('APP-AUTOMATION-CONNECTION-107: a 4xx refresh clears the shared token and the dashboard offers Connect again', async () => {
        await signIn({ email: admin.user.email, password: 'TestPassword123!' })
        await connectAsOperator(request, 'revoked-shared')
        expect(await expireAppTokenForConnection(executeQuery, 'revoked-shared')).toBe(true)
        // RFC 6749 §5.2 — 400 invalid_grant is terminal by specification.
        await mockServer.seedTokenFailure('refresh_token', 400)
        await signOut()

        await request.post('/api/automations/revoked-flow/webhook', { data: {} })

        // The dead shared credential is gone rather than retried forever…
        expect(await findAppTokenForConnection(executeQuery, 'revoked-shared')).toBeUndefined()

        // …and the dashboard says what to do about it, rather than showing a
        // healthy connection whose every automation silently fails.
        await signIn({ email: admin.user.email, password: 'TestPassword123!' })
        const listResp = await request.get('/api/admin/connections')
        expect(listResp.status()).toBe(200)
        const body = (await listResp.json()) as {
          connections: readonly { name: string; tokenCount: number; rowAction: string }[]
        }
        const row = body.connections.find((c) => c.name === 'revoked-shared')
        expect(row).toBeDefined()
        expect(row!.tokenCount).toBe(0)
        expect(row!.rowAction).toBe('connect')
      })

      await test.step('APP-AUTOMATION-CONNECTION-131: an admin signed in without the passkey the app requires cannot change or read the connection', async () => {
        await startServerWithSchema(
          {
            name: 'atelier-roux',
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
              passkeys: { requireForAdmin: true },
            },
            connections: [
              {
                name: 'company-drive',
                type: 'oauth2',
                props: {
                  clientId: 'company-drive-client',
                  clientSecret: 'company-drive-secret',
                  authorizationUrl: mockServer.getAuthorizationUrl(),
                  tokenUrl: mockServer.getTokenUrl(),
                  scopes: ['drive.file'],
                  redirectUri: 'http://localhost:3000/api/connections/company-drive/callback',
                  scope: 'app',
                },
              },
            ],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        const authorize = await request.get('/api/connections/company-drive/authorize', {
          maxRedirects: 0,
        })
        expect(authorize.status()).toBe(404)
        expect((await request.get('/api/connections/company-drive/status')).status()).toBe(404)
      })
    }
  )
})
