/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SENTINEL_ACCESS_TOKEN } from '@/infrastructure/connections/sentinel-tokens'
import {
  test,
  expect,
  countRunsByName,
  countRunsByNameAndStatus,
  expireAppTokenForConnection,
  findAppTokenForConnection,
} from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the OAuth2 client credentials grant
 *
 * Source: docs/user-stories/as-developer/automations/connections/client-credentials.md
 * User Story: US-AUTOMATIONS-CONNECTIONS-CLIENT-CREDENTIALS
 * Decision: DEC-158
 *
 * These specs assert the grant on the wire — the mock token endpoint records every request with
 * its parsed form body — and the token it returns arriving on the API call. No spec seeds a
 * token: the whole point of the grant is that nobody has to authorize anything first.
 */

interface RunStep {
  readonly name: string
  readonly status: string
  readonly error?: string
}

/** Trigger a manual automation and return its steps. */
async function runAutomation(
  request: APIRequestContext,
  automation: string
): Promise<readonly RunStep[]> {
  const trigger = await request.post(`/api/automations/${automation}/trigger`)
  expect(trigger.status()).toBe(200)
  const { id } = (await trigger.json()) as { readonly id: string }
  const detail = await request.get(`/api/automations/runs/${id}`)
  return ((await detail.json()) as { readonly steps: readonly RunStep[] }).steps
}

/** An analytics export API authenticated by client credentials. */
function machineApp(options: {
  readonly tokenUrl: string
  readonly apiUrl: string
  readonly props?: Record<string, unknown>
  readonly trigger?:
    { readonly type: 'manual' } | { readonly type: 'webhook'; readonly method: 'POST' }
  readonly env?: readonly {
    readonly key: string
    readonly default?: string
    readonly required?: boolean
  }[]
}) {
  return {
    name: 'atelier-marceau',
    auth: { strategies: [{ type: 'emailAndPassword' }] } as const,
    ...(options.env !== undefined ? { env: options.env } : {}),
    connections: [
      {
        name: 'contentsquare',
        type: 'oauth2' as const,
        baseUrl: new URL(options.apiUrl).origin,
        props: {
          grantType: 'clientCredentials' as const,
          clientId: 'atelier-cs-client',
          clientSecret: 'atelier-cs-secret',
          tokenUrl: options.tokenUrl,
          ...options.props,
        },
      },
    ],
    automations: [
      {
        name: 'export-sessions',
        trigger: options.trigger ?? { type: 'manual' as const },
        actions: [
          {
            name: 'fetch',
            type: 'http' as const,
            operator: 'get' as const,
            props: { url: options.apiUrl, connection: 'contentsquare' },
          },
        ],
      },
    ],
  }
}

/** The console's row for a connection, as `GET /api/admin/connections` lists it. */
async function adminConnectionRow(
  request: APIRequestContext,
  name: string
): Promise<Record<string, unknown>> {
  const response = await request.get('/api/admin/connections')
  expect(response.status()).toBe(200)
  const { connections } = (await response.json()) as {
    readonly connections: readonly Record<string, unknown>[]
  }
  const row = connections.find((connection) => connection['name'] === name)
  expect(row, `${name} is listed`).toBeDefined()
  return row!
}

/** "Connections to reconnect", as the console's attention strip reads it. */
async function connectionsToReconnect(
  request: APIRequestContext
): Promise<{ readonly tokensExpired: number; readonly tokensExpiredDetail: string | null }> {
  const response = await request.get('/api/admin/attention')
  expect(response.status()).toBe(200)
  return (await response.json()) as {
    readonly tokensExpired: number
    readonly tokensExpiredDetail: string | null
  }
}

/** The caller's own view of a connection, from `GET /api/connections/<name>/status`. */
async function callerConnectionStatus(
  request: APIRequestContext,
  name: string
): Promise<{
  readonly status: string
  readonly connected: boolean
  readonly expiresAt: string | null
}> {
  const response = await request.get(`/api/connections/${name}/status`)
  expect(response.status()).toBe(200)
  return (await response.json()) as {
    readonly status: string
    readonly connected: boolean
    readonly expiresAt: string | null
  }
}

test.describe('US-AUTOMATIONS-CONNECTIONS-CLIENT-CREDENTIALS: Machine-to-Machine OAuth2 Without a Consent Step', () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-001: should obtain a token with the client credentials grant on the first call and use it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A client-credentials connection nobody has authorized
      await startServerWithSchema(
        machineApp({
          tokenUrl: mockServer.getTokenUrl(),
          apiUrl: mockServer.getApiUrl('v1/exports/sessions'),
        })
      )
      await createAuthenticatedAdmin()

      // WHEN: An automation calls the API through it
      const steps = await runAutomation(request, 'export-sessions')

      // THEN: The step succeeded
      const fetchStep = steps.find((step) => step.name === 'fetch')
      expect(fetchStep?.status, fetchStep?.error).toBe('completed')

      // THEN: The token endpoint received the client credentials grant, with
      // the client authenticated by HTTP Basic (the default method)
      const tokenRequest = await mockServer.waitForTokenRequest()
      expect(tokenRequest.grantType).toBe('client_credentials')
      expect(tokenRequest.headers['authorization']).toBe(
        `Basic ${Buffer.from('atelier-cs-client:atelier-cs-secret').toString('base64')}`
      )

      // THEN: The API call carried the token that endpoint issued
      const call = await mockServer.waitForApiRequest((r) =>
        r.path.endsWith('/v1/exports/sessions')
      )
      expect(call.headers['authorization']).toMatch(/^Bearer eyJ/)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-002: should reuse a valid token so a second run makes no new token request',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A client-credentials connection whose token lives an hour
      await startServerWithSchema(
        machineApp({
          tokenUrl: mockServer.getTokenUrl(),
          apiUrl: mockServer.getApiUrl('v1/exports/sessions'),
        })
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs twice in a row
      const first = await runAutomation(request, 'export-sessions')
      const second = await runAutomation(request, 'export-sessions')

      // THEN: Both calls succeeded ...
      for (const steps of [first, second]) {
        const fetchStep = steps.find((step) => step.name === 'fetch')
        expect(fetchStep?.status, fetchStep?.error).toBe('completed')
      }

      // THEN: ... with ONE token request between them, and the same token on
      // both API calls — a provider rate-limits its token endpoint too
      const tokenRequests = await mockServer.getTokenRequests()
      expect(tokenRequests.filter((r) => r.grantType === 'client_credentials')).toHaveLength(1)
      const calls = await mockServer.getApiRequests()
      expect(calls).toHaveLength(2)
      expect(calls[1]!.headers['authorization']).toBe(calls[0]!.headers['authorization'])
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-003: should send the scopes and the audience in the token request',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A connection declaring two scopes and an audience (Auth0-style
      // APIs issue a token only for a named audience)
      await startServerWithSchema(
        machineApp({
          tokenUrl: mockServer.getTokenUrl(),
          apiUrl: mockServer.getApiUrl('v1/exports/sessions'),
          props: {
            scopes: ['data-export', 'metrics:read'],
            audience: 'https://api.contentsquare.com',
          },
        })
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const steps = await runAutomation(request, 'export-sessions')
      const fetchStep = steps.find((step) => step.name === 'fetch')
      expect(fetchStep?.status, fetchStep?.error).toBe('completed')

      // THEN: The token request named both scopes, space-separated as RFC 6749
      // requires, and the audience
      const tokenRequest = await mockServer.waitForTokenRequest(
        (r) => r.grantType === 'client_credentials'
      )
      expect(tokenRequest.body['scope']).toBe('data-export metrics:read')
      expect(tokenRequest.body['audience']).toBe('https://api.contentsquare.com')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-004: should send the client id and secret in the form body when authenticationMethod is body',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A provider that only reads client credentials from the body
      await startServerWithSchema(
        machineApp({
          tokenUrl: mockServer.getTokenUrl(),
          apiUrl: mockServer.getApiUrl('v1/exports/sessions'),
          props: { authenticationMethod: 'body' },
        })
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const steps = await runAutomation(request, 'export-sessions')
      const fetchStep = steps.find((step) => step.name === 'fetch')
      expect(fetchStep?.status, fetchStep?.error).toBe('completed')

      // THEN: The credentials are in the body and not in a Basic header
      const tokenRequest = await mockServer.waitForTokenRequest(
        (r) => r.grantType === 'client_credentials'
      )
      expect(tokenRequest.body['client_id']).toBe('atelier-cs-client')
      expect(tokenRequest.body['client_secret']).toBe('atelier-cs-secret')
      expect(tokenRequest.headers['authorization'] ?? '').not.toMatch(/^Basic /)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-005: should fail the step naming the connection when the token request is refused, making no API request',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A token endpoint that refuses the credentials with 401
      await mockServer.seedTokenFailure('client_credentials', 401)
      await startServerWithSchema(
        machineApp({
          tokenUrl: mockServer.getTokenUrl(),
          apiUrl: mockServer.getApiUrl('v1/exports/sessions'),
        })
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const steps = await runAutomation(request, 'export-sessions')

      // THEN: The client-credentials grant WAS attempted — so the failure is
      // about the refusal, not about a grant never sent ...
      const tokenRequest = await mockServer.waitForTokenRequest()
      expect(tokenRequest.grantType).toBe('client_credentials')

      // THEN: ... the step failed naming the connection, and the API was never
      // called without a token
      const fetchStep = steps.find((step) => step.name === 'fetch')
      expect(fetchStep?.status).toBe('failed')
      expect(fetchStep?.error).toContain('contentsquare')
      expect(await mockServer.getApiRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-006: should request a new token instead of reusing the stored one when the client configuration changes',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A client-credentials connection that has already obtained and
      // stored a token for the `data-export` scope
      const withScopes = (scopes: readonly string[]) =>
        machineApp({
          tokenUrl: mockServer.getTokenUrl(),
          apiUrl: mockServer.getApiUrl('v1/exports/sessions'),
          props: { scopes },
        })
      await startServerWithSchema(withScopes(['data-export']))
      await createAuthenticatedAdmin()
      await runAutomation(request, 'export-sessions')
      expect(await mockServer.getTokenRequests()).toHaveLength(1)

      // WHEN: The app restarts on the same database with one more scope, and
      // the automation runs again while the stored token is still valid
      await startServerWithSchema(withScopes(['data-export', 'sessions-read']))
      await createAuthenticatedAdmin()
      const steps = await runAutomation(request, 'export-sessions')

      // THEN: The stored token, issued for less than the connection now asks
      // for, was not reused: a second token was requested with the new scopes
      expect(steps.find((step) => step.name === 'fetch')?.status).toBe('completed')
      const tokenRequests = await mockServer.getTokenRequests()
      expect(tokenRequests).toHaveLength(2)
      expect(tokenRequests[1]?.body['scope']).toBe('data-export sessions-read')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-007: should resolve $env references in the client id, the client secret and the token URL before requesting a token in the form body',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A body-authenticated client-credentials connection that keeps
      // its client id, its secret and its token URL in the environment
      await startServerWithSchema(
        machineApp({
          tokenUrl: '$env.CONTENTSQUARE_TOKEN_URL',
          apiUrl: mockServer.getApiUrl('v1/exports/sessions'),
          env: [
            { key: 'CONTENTSQUARE_CLIENT_ID', default: 'env-cs-client-7741' },
            { key: 'CONTENTSQUARE_CLIENT_SECRET', default: 'env-cs-secret-c0ffee' },
            { key: 'CONTENTSQUARE_TOKEN_URL', default: mockServer.getTokenUrl() },
          ],
          props: {
            authenticationMethod: 'body',
            clientId: '$env.CONTENTSQUARE_CLIENT_ID',
            clientSecret: '$env.CONTENTSQUARE_CLIENT_SECRET',
          },
        })
      )
      await createAuthenticatedAdmin()

      // WHEN: An automation calls the API through it
      const steps = await runAutomation(request, 'export-sessions')

      // THEN: The step succeeded — the token URL from the environment was used
      const fetchStep = steps.find((step) => step.name === 'fetch')
      expect(fetchStep?.status, fetchStep?.error).toBe('completed')

      // THEN: The token endpoint received the resolved values in the form body,
      // and the literal `$env.` reference never reached the wire
      const tokenRequest = await mockServer.waitForTokenRequest(
        (r) => r.grantType === 'client_credentials'
      )
      expect(tokenRequest.body['client_id']).toBe('env-cs-client-7741')
      expect(tokenRequest.body['client_secret']).toBe('env-cs-secret-c0ffee')
      expect(JSON.stringify(tokenRequest.body)).not.toContain('$env.')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-008: should resolve $env references in the client id and secret before sending them by HTTP Basic',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A client-credentials connection on the default HTTP Basic
      // method whose client id and secret are `$env.` references
      await startServerWithSchema(
        machineApp({
          tokenUrl: mockServer.getTokenUrl(),
          apiUrl: mockServer.getApiUrl('v1/exports/sessions'),
          env: [
            { key: 'CONTENTSQUARE_CLIENT_ID', default: 'env-cs-client-7741' },
            { key: 'CONTENTSQUARE_CLIENT_SECRET', default: 'env-cs-secret-c0ffee' },
          ],
          props: {
            clientId: '$env.CONTENTSQUARE_CLIENT_ID',
            clientSecret: '$env.CONTENTSQUARE_CLIENT_SECRET',
          },
        })
      )
      await createAuthenticatedAdmin()

      // WHEN: An automation calls the API through it
      const steps = await runAutomation(request, 'export-sessions')
      const fetchStep = steps.find((step) => step.name === 'fetch')
      expect(fetchStep?.status, fetchStep?.error).toBe('completed')

      // THEN: The Basic header decodes to the RESOLVED id and secret, not to
      // the `$env.` references
      const tokenRequest = await mockServer.waitForTokenRequest(
        (r) => r.grantType === 'client_credentials'
      )
      const header = tokenRequest.headers['authorization'] ?? ''
      expect(header).toMatch(/^Basic /)
      const decoded = Buffer.from(header.replace(/^Basic /, ''), 'base64').toString('utf-8')
      expect(decoded).toBe('env-cs-client-7741:env-cs-secret-c0ffee')
      expect(decoded).not.toContain('$env.')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-009: should skip the run, naming the connection and the variable, when the client id or secret reads a variable that is not set',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: A client-credentials connection whose secret is declared as a
      // variable this instance does not set — the analytics export is not
      // switched on here yet
      await startServerWithSchema(
        machineApp({
          tokenUrl: mockServer.getTokenUrl(),
          apiUrl: mockServer.getApiUrl('v1/exports/sessions'),
          env: [
            { key: 'CONTENTSQUARE_CLIENT_ID', default: 'env-cs-client-7741' },
            { key: 'ATELIER_CS_SECRET_NOT_PROVISIONED', required: false },
          ],
          props: {
            clientId: '$env.CONTENTSQUARE_CLIENT_ID',
            clientSecret: '$env.ATELIER_CS_SECRET_NOT_PROVISIONED',
          },
        })
      )
      await createAuthenticatedAdmin()

      // WHEN: An automation calls the API through it
      const trigger = await request.post('/api/automations/export-sessions/trigger')
      expect(trigger.status()).toBe(200)
      const { id } = (await trigger.json()) as { readonly id: string }

      // THEN: The run is recorded skipped, saying which connection is not
      // configured and which variable to set
      const detail = await request.get(`/api/automations/runs/${id}`)
      expect(detail.status()).toBe(200)
      const run = (await detail.json()) as { readonly status: string; readonly error?: string }
      expect(run.status).toBe('skipped')
      expect(run.error).toBe(
        'Connection "contentsquare" is not configured: ATELIER_CS_SECRET_NOT_PROVISIONED is not set'
      )

      // THEN: It ran once — a skipped run is not retried
      expect(await countRunsByName(executeQuery, 'export-sessions')).toBe(1)

      // THEN: Nothing left for the service: no token request, no API call
      expect(await mockServer.getTokenRequests()).toHaveLength(0)
      const calls = await mockServer.getApiRequests()
      expect(calls.some((call) => call.path.endsWith('/v1/exports/sessions'))).toBe(false)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-010: should refuse to store a token shaped like the test placeholder on a public deployment, even without NODE_ENV=production',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, executeQuery, mockServer }) => {
      // GIVEN: A token endpoint that answers with the placeholder token the
      // E2E harness writes for its own users, and no NODE_ENV=production —
      // the binary and a self-built image do not set it
      await mockServer.seedTokenResponseFields({ access_token: SENTINEL_ACCESS_TOKEN })
      const app = machineApp({
        tokenUrl: mockServer.getTokenUrl(),
        apiUrl: mockServer.getApiUrl('v1/exports/sessions'),
        trigger: { type: 'webhook', method: 'POST' },
      })

      // GIVEN: The app deployed at a public address. The webhook is called
      // without a session, so no sign-in is needed on this posture
      await startServerWithSchema(app, {
        env: {
          BASE_URL: 'https://analytics.atelier-marceau.example',
          SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1',
        },
      })

      // WHEN: An automation calls the API through the connection
      await request.post('/api/automations/export-sessions/webhook', {
        data: { day: '2026-10-28' },
      })

      // THEN: The token endpoint was asked — the refusal happens at storage,
      // not because the request never left
      const tokenRequest = await mockServer.waitForTokenRequest(
        (r) => r.grantType === 'client_credentials'
      )
      expect(tokenRequest.grantType).toBe('client_credentials')

      // THEN: The run failed, and the placeholder was never stored as the
      // app's shared token nor sent to the API
      await expect
        .poll(() => countRunsByNameAndStatus(executeQuery, 'export-sessions', 'failed'))
        .toBe(1)
      expect(await findAppTokenForConnection(executeQuery, 'contentsquare')).toBeUndefined()
      const calls = await mockServer.getApiRequests()
      expect(
        calls.some((call) =>
          (call.headers['authorization'] ?? '').includes('signature-placeholder')
        )
      ).toBe(false)

      // CONTROL: The same app on a local address stores the same token — the
      // refusal above is the deployment's posture, not the shape of the answer.
      // `BASE_URL` is blanked: an in-process boot keeps the previous boot's keys
      await startServerWithSchema(app, {
        freshDatabase: true,
        env: { BASE_URL: '', SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1' },
      })
      await request.post('/api/automations/export-sessions/webhook', {
        data: { day: '2026-10-28' },
      })
      await expect
        .poll(
          async () => (await findAppTokenForConnection(executeQuery, 'contentsquare')) !== undefined
        )
        .toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-011: should read active with no connect action and stay out of the connections to reconnect before its first call',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A client-credentials connection no automation has called yet
      await startServerWithSchema(
        machineApp({
          tokenUrl: mockServer.getTokenUrl(),
          apiUrl: mockServer.getApiUrl('v1/exports/sessions'),
        })
      )
      await createAuthenticatedAdmin()

      // WHEN: The operator reads the connection list
      const row = await adminConnectionRow(request, 'contentsquare')

      // THEN: It is active, holds no token yet, renews itself and offers no
      // Connect: nobody authorizes a machine-to-machine grant
      expect(row['status']).toBe('active')
      expect(row['tokenCount']).toBe(0)
      expect(row['expiresAt']).toBeNull()
      expect(row['renewal']).toBe('automatic')
      expect(row['rowAction']).toBe('none')

      // THEN: Connections to reconnect does not count it
      const attention = await connectionsToReconnect(request)
      expect(attention.tokensExpired).toBe(0)
      expect(attention.tokensExpiredDetail ?? '').not.toContain('contentsquare')

      // THEN: The connection's own status says it is usable, with no expiry yet
      expect(await callerConnectionStatus(request, 'contentsquare')).toEqual(
        expect.objectContaining({ status: 'connected', connected: true, expiresAt: null })
      )

      // THEN: Reading the status asked the token endpoint nothing
      expect(await mockServer.getTokenRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-012: should keep reading active with no reconnect action once it holds a token, and after that token expires',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: A client-credentials connection an automation has called once,
      // so it stores the token the endpoint issued
      await startServerWithSchema(
        machineApp({
          tokenUrl: mockServer.getTokenUrl(),
          apiUrl: mockServer.getApiUrl('v1/exports/sessions'),
        })
      )
      await createAuthenticatedAdmin()
      const steps = await runAutomation(request, 'export-sessions')
      const fetchStep = steps.find((step) => step.name === 'fetch')
      expect(fetchStep?.status, fetchStep?.error).toBe('completed')
      const stored = await findAppTokenForConnection(executeQuery, 'contentsquare')
      expect(stored).toBeDefined()

      // WHEN: The operator reads the connection list
      const fresh = await adminConnectionRow(request, 'contentsquare')

      // THEN: It is active, reports the stored token's expiry, renews itself
      // and offers neither Reconnect nor Disconnect
      expect(fresh['status']).toBe('active')
      expect(fresh['expiresAt']).not.toBeNull()
      expect(Date.parse(String(fresh['expiresAt']))).toBe(new Date(stored!.expiresAt!).getTime())
      expect(fresh['renewal']).toBe('automatic')
      expect(fresh['rowAction']).toBe('none')
      expect((await connectionsToReconnect(request)).tokensExpired).toBe(0)
      const caller = await callerConnectionStatus(request, 'contentsquare')
      expect(caller.status).toBe('connected')
      expect(caller.connected).toBe(true)
      expect(Date.parse(String(caller.expiresAt))).toBe(new Date(stored!.expiresAt!).getTime())

      // WHEN: That token expires
      expect(await expireAppTokenForConnection(executeQuery, 'contentsquare')).toBe(true)

      // THEN: It still reads active with no action, and is still not counted:
      // the next call simply asks the token endpoint again
      const lapsed = await adminConnectionRow(request, 'contentsquare')
      expect(lapsed['status']).toBe('active')
      expect(lapsed['rowAction']).toBe('none')
      expect((await connectionsToReconnect(request)).tokensExpired).toBe(0)
      expect((await callerConnectionStatus(request, 'contentsquare')).status).toBe('connected')
    }
  )

  // ─── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-REGRESSION: an automation can call a machine API authenticated by client credentials, reusing the token',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      await startServerWithSchema(
        machineApp({
          tokenUrl: mockServer.getTokenUrl(),
          apiUrl: mockServer.getApiUrl('v1/exports/sessions'),
          props: { scopes: ['data-export'], audience: 'https://api.contentsquare.com' },
        })
      )
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-011: Read active with no connect action before the first call', async () => {
        const row = await adminConnectionRow(request, 'contentsquare')
        expect(row['status']).toBe('active')
        expect(row['renewal']).toBe('automatic')
        expect(row['rowAction']).toBe('none')
        expect((await connectionsToReconnect(request)).tokensExpired).toBe(0)
        expect((await callerConnectionStatus(request, 'contentsquare')).connected).toBe(true)
        expect(await mockServer.getTokenRequests()).toHaveLength(0)
      })

      await test.step('APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-001: Obtain and use a token', async () => {
        const steps = await runAutomation(request, 'export-sessions')
        const fetchStep = steps.find((step) => step.name === 'fetch')
        expect(fetchStep?.status, fetchStep?.error).toBe('completed')
        const tokenRequest = await mockServer.waitForTokenRequest()
        expect(tokenRequest.grantType).toBe('client_credentials')
        expect(tokenRequest.headers['authorization']).toMatch(/^Basic /)
      })

      await test.step('APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-003: Send scopes and audience', async () => {
        const tokenRequest = await mockServer.waitForTokenRequest()
        expect(tokenRequest.body['scope']).toBe('data-export')
        expect(tokenRequest.body['audience']).toBe('https://api.contentsquare.com')
      })

      await test.step('APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-002: Reuse the valid token', async () => {
        await runAutomation(request, 'export-sessions')
        expect(await mockServer.getTokenRequests()).toHaveLength(1)
        expect(await mockServer.getApiRequests()).toHaveLength(2)
      })

      await test.step('APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-012: Keep reading active with no reconnect action, before and after the token expires', async () => {
        const fresh = await adminConnectionRow(request, 'contentsquare')
        expect(fresh['status']).toBe('active')
        expect(fresh['expiresAt']).not.toBeNull()
        expect(fresh['rowAction']).toBe('none')
        expect(await expireAppTokenForConnection(executeQuery, 'contentsquare')).toBe(true)
        const lapsed = await adminConnectionRow(request, 'contentsquare')
        expect(lapsed['status']).toBe('active')
        expect(lapsed['rowAction']).toBe('none')
        expect((await connectionsToReconnect(request)).tokensExpired).toBe(0)
        expect((await callerConnectionStatus(request, 'contentsquare')).status).toBe('connected')
      })

      await test.step('APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-006: Request a new token when the client configuration changes', async () => {
        // The same database, a different credential placement: the token stored
        // by the steps above was obtained under another configuration.
        await mockServer.clear()
        await startServerWithSchema(
          machineApp({
            tokenUrl: mockServer.getTokenUrl(),
            apiUrl: mockServer.getApiUrl('v1/exports/sessions'),
            props: { authenticationMethod: 'body' },
          })
        )
        await createAuthenticatedAdmin()
        await runAutomation(request, 'export-sessions')
        expect(await mockServer.getTokenRequests()).toHaveLength(1)
      })

      await test.step('APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-004: Send credentials in the body', async () => {
        const tokenRequest = await mockServer.waitForTokenRequest()
        expect(tokenRequest.body['client_secret']).toBe('atelier-cs-secret')
      })

      await test.step('APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-005: Fail on a refused token request', async () => {
        await mockServer.clear()
        await mockServer.seedTokenFailure('client_credentials', 401)
        await startServerWithSchema(
          machineApp({
            tokenUrl: mockServer.getTokenUrl(),
            apiUrl: mockServer.getApiUrl('v1/exports/sessions'),
          })
        )
        await createAuthenticatedAdmin()
        const steps = await runAutomation(request, 'export-sessions')
        expect(steps.find((step) => step.name === 'fetch')?.status).toBe('failed')
        expect(await mockServer.getApiRequests()).toHaveLength(0)
      })

      await test.step('APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-007: Resolve $env in the client id, the secret and the token URL', async () => {
        await mockServer.clear()
        await startServerWithSchema(
          machineApp({
            tokenUrl: '$env.CONTENTSQUARE_TOKEN_URL',
            apiUrl: mockServer.getApiUrl('v1/exports/sessions'),
            env: [
              { key: 'CONTENTSQUARE_CLIENT_ID', default: 'env-cs-client-7741' },
              { key: 'CONTENTSQUARE_CLIENT_SECRET', default: 'env-cs-secret-c0ffee' },
              { key: 'CONTENTSQUARE_TOKEN_URL', default: mockServer.getTokenUrl() },
            ],
            props: {
              authenticationMethod: 'body',
              clientId: '$env.CONTENTSQUARE_CLIENT_ID',
              clientSecret: '$env.CONTENTSQUARE_CLIENT_SECRET',
            },
          })
        )
        await createAuthenticatedAdmin()
        const steps = await runAutomation(request, 'export-sessions')
        expect(steps.find((step) => step.name === 'fetch')?.status).toBe('completed')
        const tokenRequest = await mockServer.waitForTokenRequest()
        expect(tokenRequest.body['client_id']).toBe('env-cs-client-7741')
        expect(tokenRequest.body['client_secret']).toBe('env-cs-secret-c0ffee')
      })

      await test.step('APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-008: Resolve $env in the Basic credentials', async () => {
        await mockServer.clear()
        const app = machineApp({
          tokenUrl: mockServer.getTokenUrl(),
          apiUrl: mockServer.getApiUrl('v1/exports/sessions'),
          env: [
            { key: 'CONTENTSQUARE_CLIENT_ID', default: 'env-cs-client-7741' },
            { key: 'CONTENTSQUARE_CLIENT_SECRET', default: 'env-cs-secret-c0ffee' },
            { key: 'ATELIER_CS_SECRET_NOT_PROVISIONED', required: false },
          ],
          props: {
            clientId: '$env.CONTENTSQUARE_CLIENT_ID',
            clientSecret: '$env.CONTENTSQUARE_CLIENT_SECRET',
          },
        })
        // A second connection whose secret is not provisioned, for -009 below.
        await startServerWithSchema({
          ...app,
          connections: [
            ...app.connections,
            {
              name: 'contentsquare-pending',
              type: 'oauth2' as const,
              baseUrl: mockServer.getApiUrl(''),
              props: {
                grantType: 'clientCredentials' as const,
                clientId: '$env.CONTENTSQUARE_CLIENT_ID',
                clientSecret: '$env.ATELIER_CS_SECRET_NOT_PROVISIONED',
                tokenUrl: mockServer.getTokenUrl(),
              },
            },
          ],
          automations: [
            ...app.automations,
            {
              name: 'export-sessions-pending',
              trigger: { type: 'manual' as const },
              actions: [
                {
                  name: 'fetch',
                  type: 'http' as const,
                  operator: 'get' as const,
                  props: {
                    url: mockServer.getApiUrl('v1/exports/sessions'),
                    connection: 'contentsquare-pending',
                  },
                },
              ],
            },
          ],
        })
        await createAuthenticatedAdmin()
        await runAutomation(request, 'export-sessions')
        const tokenRequest = await mockServer.waitForTokenRequest()
        expect(tokenRequest.headers['authorization']).toBe(
          `Basic ${Buffer.from('env-cs-client-7741:env-cs-secret-c0ffee').toString('base64')}`
        )
      })

      await test.step('APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-009: should skip the run, naming the connection and the variable, when the client id or secret reads a variable that is not set', async () => {
        await mockServer.clear()
        const trigger = await request.post('/api/automations/export-sessions-pending/trigger')
        expect(trigger.status()).toBe(200)
        const { id } = (await trigger.json()) as { readonly id: string }
        const run = (await (await request.get(`/api/automations/runs/${id}`)).json()) as {
          readonly status: string
          readonly error?: string
        }
        expect(run.status).toBe('skipped')
        expect(run.error).toBe(
          'Connection "contentsquare-pending" is not configured: ATELIER_CS_SECRET_NOT_PROVISIONED is not set'
        )
        expect(await countRunsByName(executeQuery, 'export-sessions-pending')).toBe(1)
        expect(await mockServer.getTokenRequests()).toHaveLength(0)
        expect(await mockServer.getApiRequests()).toHaveLength(0)
      })

      await test.step('APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-010: Refuse to store a test placeholder token on a public deployment', async () => {
        await mockServer.clear()
        await mockServer.seedTokenResponseFields({ access_token: SENTINEL_ACCESS_TOKEN })
        const placeholderApp = machineApp({
          tokenUrl: mockServer.getTokenUrl(),
          apiUrl: mockServer.getApiUrl('v1/exports/sessions'),
          trigger: { type: 'webhook', method: 'POST' },
        })
        await startServerWithSchema(placeholderApp, {
          freshDatabase: true,
          env: {
            BASE_URL: 'https://analytics.atelier-marceau.example',
            SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1',
          },
        })
        await request.post('/api/automations/export-sessions/webhook', {
          data: { day: '2026-10-28' },
        })
        await mockServer.waitForTokenRequest((r) => r.grantType === 'client_credentials')
        await expect
          .poll(() => countRunsByNameAndStatus(executeQuery, 'export-sessions', 'failed'))
          .toBe(1)
        expect(await findAppTokenForConnection(executeQuery, 'contentsquare')).toBeUndefined()
        const calls = await mockServer.getApiRequests()
        expect(
          calls.some((call) =>
            (call.headers['authorization'] ?? '').includes('signature-placeholder')
          )
        ).toBe(false)

        // The same app on a local address stores it: the refusal is the posture
        await startServerWithSchema(placeholderApp, {
          freshDatabase: true,
          env: { BASE_URL: '', SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1' },
        })
        await request.post('/api/automations/export-sessions/webhook', {
          data: { day: '2026-10-28' },
        })
        await expect
          .poll(
            async () =>
              (await findAppTokenForConnection(executeQuery, 'contentsquare')) !== undefined
          )
          .toBe(true)
      })
    }
  )
})
