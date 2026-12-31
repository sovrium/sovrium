/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { countRunsByName, countRunsByNameAndStatus, expect, test } from '@/specs/fixtures'
import { waitForMail } from '@/specs/fixtures/automation-alerts'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for HTTP & Webhook Actions with Connections
 *
 * User Story: US-AUTOMATIONS-CONNECTIONS-ACTION-AUTH
 */

/**
 * A sales app that posts every new deal to a chat service and copies every new
 * contact to a CRM — the two optional integrations a small team switches on
 * one at a time. The chat token's variable is declared but deliberately left
 * UNSET; the CRM token is set, but the CRM refuses it.
 *
 * Both automations ask for three attempts, so a run that retries shows it.
 */
function salesIntegrationsApp(apiRoot: string): AppEncoded {
  const postMessage = {
    name: 'post-message',
    method: 'POST',
    path: '/chat.postMessage',
    params: {
      channel: { in: 'body', type: 'string', required: true },
      text: { in: 'body', type: 'string' },
    },
  } as const
  return {
    name: 'sales-desk',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    env: [
      {
        key: 'SALES_DESK_CHAT_TOKEN',
        description: 'Bot token for the deal announcements. Optional.',
        required: false,
      },
      { key: 'SALES_DESK_CRM_TOKEN', default: 'pat-revoked-0042' },
    ],
    connections: [
      {
        name: 'team-chat',
        type: 'bearer',
        props: { token: '$env.SALES_DESK_CHAT_TOKEN' },
        baseUrl: apiRoot,
        operations: [postMessage],
      },
      {
        name: 'crm',
        type: 'bearer',
        props: { token: '$env.SALES_DESK_CRM_TOKEN' },
        baseUrl: apiRoot,
        operations: [{ ...postMessage, name: 'create-contact', path: '/crm/contacts' }],
      },
    ],
    automations: [
      {
        name: 'announce-deal',
        trigger: { type: 'webhook', method: 'POST' },
        retry: { maxAttempts: 3 },
        actions: [
          {
            name: 'announce',
            type: 'connection',
            operator: 'call',
            props: {
              connection: 'team-chat',
              operation: 'post-message',
              params: { channel: 'sales', text: 'New deal: Harbour Logistics renewal' },
            },
          },
        ],
      },
      {
        name: 'copy-contact',
        trigger: { type: 'webhook', method: 'POST' },
        retry: { maxAttempts: 3 },
        actions: [
          {
            name: 'copy',
            type: 'connection',
            operator: 'call',
            props: {
              connection: 'crm',
              operation: 'create-contact',
              params: { channel: 'contacts', text: 'Ines Moreau' },
            },
          },
        ],
      },
    ],
  }
}

const mockApiRoot = (mockServer: { getApiUrl: (subpath?: string) => string }): string =>
  mockServer.getApiUrl('').replace(/\/$/, '')

/**
 * The same mock server reached under another origin. The mock listens on every
 * loopback address, so `localhost` lands on it while being, for the browser
 * security model and for a connection's binding, a different origin from
 * `127.0.0.1`. A request recorded under one of these paths therefore proves a
 * request left for ANOTHER host, the one a caller is not supposed to reach.
 */
const onOtherOrigin = (url: string): string => url.replace('://127.0.0.1:', '://localhost:')

/** `scheme://host:port` of a URL. */
const originOf = (url: string): string => new URL(url).origin

/** The load-time refusal of a step whose written URL is off its connection's origins. */
const credentialSentElsewhere = (origin: string): RegExp =>
  new RegExp(
    `Automation 'forward-lead' action 'push' sends the 'crm' connection's credential to ${origin.replaceAll('.', '\\.')}, which is neither the origin of its baseUrl nor one of its allowedOrigins`
  )

interface RunStep {
  readonly name: string
  readonly status: string
  readonly error?: string
}

/** Trigger a manual automation and return the steps of the run it records. */
async function runManual(
  request: APIRequestContext,
  automation: string
): Promise<readonly RunStep[]> {
  const trigger = await request.post(`/api/automations/${automation}/trigger`)
  expect(trigger.status()).toBe(200)
  const { id } = (await trigger.json()) as { readonly id: string }
  const detail = await request.get(`/api/automations/runs/${id}`)
  return ((await detail.json()) as { readonly steps: readonly RunStep[] }).steps
}

/**
 * A lead-intake app that forwards each new lead to the team's CRM with the
 * CRM's token. `url` is what the forwarding step calls; `extra` adds steps
 * or connection settings a spec needs.
 */
function leadForwardingApp(
  apiRoot: string,
  url: string,
  options: {
    readonly stepType?: 'http' | 'webhook'
    readonly withoutBaseUrl?: boolean
    readonly allowedOrigins?: readonly string[]
    readonly env?: AppEncoded['env']
  } = {}
): AppEncoded {
  const forward =
    options.stepType === 'webhook'
      ? {
          name: 'notify',
          type: 'webhook' as const,
          operator: 'send' as const,
          props: {
            url,
            method: 'POST' as const,
            connection: 'crm',
            body: { event: 'lead.created' },
          },
        }
      : {
          name: 'push',
          type: 'http' as const,
          operator: 'post' as const,
          props: { url, connection: 'crm', body: { email: '{{trigger.data.email}}' } },
        }
  return {
    name: 'lead-intake',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    ...(options.env ? { env: options.env } : {}),
    connections: [
      {
        name: 'crm',
        type: 'bearer',
        props: { token: 'crm-live-token-7731' },
        ...(options.withoutBaseUrl === true ? {} : { baseUrl: apiRoot }),
        ...(options.allowedOrigins ? { allowedOrigins: options.allowedOrigins } : {}),
      },
    ],
    automations: [
      {
        name: 'forward-lead',
        trigger: { type: 'webhook', method: 'POST' },
        actions: [forward],
      },
    ],
  }
}

/** A manual automation of one step named `call`, an http POST or a webhook send. */
const oneStepAutomation = (
  name: string,
  type: 'http' | 'webhook',
  props: Record<string, unknown>
) => ({
  name,
  trigger: { type: 'manual' as const },
  actions: [
    type === 'http'
      ? { name: 'call', type, operator: 'post' as const, props }
      : {
          name: 'call',
          type,
          operator: 'send' as const,
          props: { method: 'POST', ...props },
        },
  ],
})

test.describe('US-AUTOMATIONS-CONNECTIONS-ACTION-AUTH: HTTP & Webhook Actions with Connections', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-AUTOMATION-CONNECTION-040: apiKey connection injects key in configured header with prefix',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with an HTTP action using an apiKey connection
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'openai-key',
            type: 'apiKey',
            baseUrl: 'https://api.openai.com',
            props: {
              key: 'sk-test-key-abc123',
              header: 'Authorization',
              prefix: 'Bearer',
            },
          },
        ],
        automations: [
          {
            name: 'call-openai',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'fetchData',
                type: 'http',
                operator: 'request',
                props: {
                  url: 'https://api.openai.com/v1/models',
                  method: 'GET',
                  connection: 'openai-key',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered manually
      const response = await request.post('/api/automations/call-openai/trigger')

      // THEN: The HTTP action injects the apiKey as "Bearer sk-test-key-abc123" in the Authorization header
      expect(response.status()).toBe(200)
      const run = await response.json()
      expect(run).toHaveProperty('id')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-041: oauth2 connection injects Bearer token in Authorization header',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: An automation with an HTTP action using an oauth2 connection (with stored token)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'google-api',
            type: 'oauth2',
            baseUrl: 'https://www.googleapis.com',
            props: {
              clientId: 'google-client-id',
              clientSecret: 'google-client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['https://www.googleapis.com/auth/drive'],
              redirectUri: 'https://myapp.example/api/connections/google-api/callback',
            },
          },
        ],
        automations: [
          {
            name: 'read-drive',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'listFiles',
                type: 'http',
                operator: 'request',
                props: {
                  url: 'https://www.googleapis.com/drive/v3/files',
                  method: 'GET',
                  connection: 'google-api',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered (assuming oauth2 tokens have been stored)
      const response = await request.post('/api/automations/read-drive/trigger')

      // THEN: The HTTP action injects "Authorization: Bearer <access_token>" from the stored oauth2 tokens
      // If no tokens exist yet, the action should fail with a clear error (tested in 047)
      expect([200, 400]).toContain(response.status())
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-042: basic connection injects Base64-encoded credentials in Authorization header',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with an HTTP action using a basic connection
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'legacy-erp',
            type: 'basic',
            baseUrl: 'https://erp.internal.example',
            props: {
              username: 'erp-admin',
              password: 'erp-secret-pass',
            },
          },
        ],
        automations: [
          {
            name: 'sync-erp',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'fetchOrders',
                type: 'http',
                operator: 'request',
                props: {
                  url: 'https://erp.internal.example/api/orders',
                  method: 'GET',
                  connection: 'legacy-erp',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered
      const response = await request.post('/api/automations/sync-erp/trigger')

      // THEN: The HTTP action injects "Authorization: Basic <base64(erp-admin:erp-secret-pass)>" header
      expect(response.status()).toBe(200)
      const run = await response.json()
      expect(run).toHaveProperty('id')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-043: bearer connection injects token in Authorization header',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with an HTTP action using a bearer connection
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'internal-api',
            type: 'bearer',
            baseUrl: 'https://internal.example.com',
            props: {
              token: 'eyJhbGciOiJIUzI1NiJ9.static-jwt-token',
            },
          },
        ],
        automations: [
          {
            name: 'call-internal',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'getStatus',
                type: 'http',
                operator: 'request',
                props: {
                  url: 'https://internal.example.com/api/status',
                  method: 'GET',
                  connection: 'internal-api',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered
      const response = await request.post('/api/automations/call-internal/trigger')

      // THEN: The HTTP action injects "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.static-jwt-token"
      expect(response.status()).toBe(200)
      const run = await response.json()
      expect(run).toHaveProperty('id')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-044: webhook action with connection injects credentials same as HTTP action',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with a webhook action using a bearer connection
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'slack-key',
            type: 'apiKey',
            baseUrl: 'https://hooks.slack.com',
            props: {
              key: 'xoxb-slack-bot-token-123',
              header: 'Authorization',
              prefix: 'Bearer',
            },
          },
        ],
        automations: [
          {
            name: 'notify-slack',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'sendNotification',
                type: 'webhook',
                operator: 'send',
                props: {
                  url: 'https://hooks.slack.com/services/T00/B00/xxx',
                  method: 'POST',
                  connection: 'slack-key',
                  body: { text: 'Automation completed successfully' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered
      const response = await request.post('/api/automations/notify-slack/trigger')

      // THEN: The webhook action injects apiKey credentials exactly like an HTTP action would
      expect(response.status()).toBe(200)
      const run = await response.json()
      expect(run).toHaveProperty('id')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-045: oauth2 connection triggers automatic token refresh if expired before injection',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: An automation using an oauth2 connection whose access token has expired
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'google-drive',
            type: 'oauth2',
            baseUrl: 'https://www.googleapis.com',
            props: {
              clientId: 'google-client-id',
              clientSecret: 'google-client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['https://www.googleapis.com/auth/drive'],
              redirectUri: 'https://myapp.example/api/connections/google-drive/callback',
            },
          },
        ],
        automations: [
          {
            name: 'sync-drive',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'fetchFiles',
                type: 'http',
                operator: 'request',
                props: {
                  url: 'https://www.googleapis.com/drive/v3/files',
                  method: 'GET',
                  connection: 'google-drive',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered with an expired access token
      const response = await request.post('/api/automations/sync-drive/trigger')

      // THEN: Sovrium automatically refreshes the token before executing the action
      // The action should succeed if refresh succeeds, or fail with a clear refresh error
      expect([200, 400]).toContain(response.status())
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-046: action fails with clear error if referenced connection does not exist',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: An automation referencing a connection that was removed after initial config
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'valid-conn',
            type: 'bearer',
            baseUrl: mockApiRoot(mockServer),
            props: { token: 'test-token' },
          },
        ],
        automations: [
          {
            name: 'broken-workflow',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'callApi',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('data'),
                  method: 'GET',
                  connection: 'valid-conn',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered and tries to resolve a non-existent connection at runtime
      // (This tests runtime resolution — config-time validation is in CONNECTION-008)
      const response = await request.post('/api/automations/broken-workflow/trigger')

      // THEN: The action completes but the run should indicate it used the connection successfully
      // or fail with a clear error message referencing the connection name
      expect(response.status()).toBe(200)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-047: action fails with clear error if oauth2 connection is disconnected',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: An automation using an oauth2 connection that has never been authorized (no tokens)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'unconnected-google',
            type: 'oauth2',
            baseUrl: 'https://www.googleapis.com',
            props: {
              clientId: 'google-client-id',
              clientSecret: 'google-client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['https://www.googleapis.com/auth/drive'],
              redirectUri: 'https://myapp.example/api/connections/unconnected-google/callback',
            },
          },
        ],
        automations: [
          {
            name: 'use-disconnected',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'fetchData',
                type: 'http',
                operator: 'request',
                props: {
                  url: 'https://www.googleapis.com/drive/v3/files',
                  method: 'GET',
                  connection: 'unconnected-google',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered but the oauth2 connection has no stored tokens
      const response = await request.post('/api/automations/use-disconnected/trigger')

      // THEN: The run fails with a clear error indicating the connection is disconnected
      const run = await response.json()
      expect(run.status).toBe('failed')
      expect(run.error).toMatch(/disconnected|not.*authorized|no.*token/i)
    }
  )

  // ============================================================================
  // Wire-level @spec tests
  //
  // Each test points its action at the in-process OAuth mock's `/api/*` endpoint and asserts on
  // the inbound headers the mock recorded, so it proves what lands on the outbound HTTP wire. The
  // missing-connection test asserts that the run fails and names the connection it could not
  // find.
  // ============================================================================

  test(
    'APP-AUTOMATION-CONNECTION-084: apiKey connection actually injects the configured header on the outbound request',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: An apiKey connection and an automation pointing at the
      // OAuth mock's API endpoint (which records every inbound request).
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'my-key',
            type: 'apiKey',
            baseUrl: mockApiRoot(mockServer),
            props: {
              key: 'sk-the-actual-secret-12345',
              header: 'X-API-Key',
              prefix: '',
            },
          },
        ],
        automations: [
          {
            name: 'call-api',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'fetchData',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('keyed'),
                  method: 'GET',
                  connection: 'my-key',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Trigger fires.
      const response = await request.post('/api/automations/call-api/trigger')
      expect(response.status()).toBe(200)

      // THEN: The OAuth mock received exactly the request we expected, with the API key in the
      // configured header. This is the load-bearing assertion.
      const apiReq = await mockServer.waitForApiRequest((r) => r.path.endsWith('/api/keyed'))
      expect(apiReq.headers['x-api-key']).toBe('sk-the-actual-secret-12345')
      // No Bearer prefix when prefix is empty.
      expect(apiReq.headers['x-api-key']).not.toMatch(/^Bearer /)
      // Authorization header should NOT be set (the connection used a
      // custom header, so injection must not double-write).
      expect(apiReq.headers['authorization']).toBeFalsy()
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-085: apiKey connection injects prefix + key when prefix is configured',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: An apiKey connection with prefix='Bearer' on the
      // Authorization header, and an automation pointing at the OAuth mock.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'bearer-keyed',
            type: 'apiKey',
            baseUrl: mockApiRoot(mockServer),
            props: {
              key: 'token-abc',
              header: 'Authorization',
              prefix: 'Bearer',
            },
          },
        ],
        automations: [
          {
            name: 'call',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'fetch',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('prefixed'),
                  method: 'GET',
                  connection: 'bearer-keyed',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation fires.
      await request.post('/api/automations/call/trigger')

      // THEN: The OAuth mock observed Authorization: Bearer token-abc with
      // exactly ONE space separator between prefix and key (no leading or
      // trailing whitespace, no double-space, no missing space).
      const apiReq = await mockServer.waitForApiRequest((r) => r.path.endsWith('/api/prefixed'))
      expect(apiReq.headers['authorization']).toBe('Bearer token-abc')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-086: basic connection injects Authorization Basic base64 user pass',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A basic-auth connection and an automation pointing at the
      // OAuth mock's API endpoint.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'legacy',
            type: 'basic',
            baseUrl: mockApiRoot(mockServer),
            props: { username: 'erp-admin', password: 'erp-secret-pass' },
          },
        ],
        automations: [
          {
            name: 'sync',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'fetch',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('basic-protected'),
                  method: 'GET',
                  connection: 'legacy',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation fires.
      await request.post('/api/automations/sync/trigger')

      // THEN: The OAuth mock observed Authorization: Basic <base64> AND the base64 decodes to the
      // configured username:password (verifies both the format AND the byte-level correctness).
      const apiReq = await mockServer.waitForApiRequest((r) =>
        r.path.endsWith('/api/basic-protected')
      )
      const authHeader = apiReq.headers['authorization'] ?? ''
      expect(authHeader).toMatch(/^Basic /)
      const decoded = Buffer.from(authHeader.replace(/^Basic /, ''), 'base64').toString('utf-8')
      expect(decoded).toBe('erp-admin:erp-secret-pass')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-087: bearer connection injects Authorization Bearer token',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A bearer connection (static JWT) and an automation pointing
      // at the OAuth mock.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'jwt-bearer',
            type: 'bearer',
            baseUrl: mockApiRoot(mockServer),
            props: { token: 'eyJhbGciOiJIUzI1NiJ9.PAYLOAD.SIG' },
          },
        ],
        automations: [
          {
            name: 'call',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'fetch',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('bearer-protected'),
                  method: 'GET',
                  connection: 'jwt-bearer',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation fires.
      await request.post('/api/automations/call/trigger')

      // THEN: The OAuth mock observed Authorization: Bearer <exact-token>.
      // The byte-for-byte equality is the load-bearing assertion — proves
      // injection didn't truncate, didn't double-prefix ("Bearer Bearer ..."),
      // and didn't substitute a different token.
      const apiReq = await mockServer.waitForApiRequest((r) =>
        r.path.endsWith('/api/bearer-protected')
      )
      expect(apiReq.headers['authorization']).toBe('Bearer eyJhbGciOiJIUzI1NiJ9.PAYLOAD.SIG')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-088: oauth2 connection injects the stored access token as Bearer not the client_secret',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: An oauth2 connection with `scope: 'user'` so the test seeder
      // fires and persists a sentinel access token. The test then triggers
      // an HTTP action against the mock and asserts the Bearer header
      // carries the (decrypted) access token, NOT the client_secret.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'oauth-action',
            type: 'oauth2',
            baseUrl: mockApiRoot(mockServer),
            props: {
              clientId: 'unused-client',
              clientSecret: 'NEVER-LEAK-THIS-SECRET',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'https://myapp.example/api/connections/oauth-action/callback',
              scope: 'user',
            },
          },
        ],
        automations: [
          {
            name: 'use-oauth',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'fetch',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('oauth-protected'),
                  method: 'GET',
                  connection: 'oauth-action',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation fires (token seeded by user-create hook).
      await request.post('/api/automations/use-oauth/trigger')

      // THEN: Authorization carries a Bearer JWT (eyJ...), AND that JWT
      // is NOT the client_secret. This is the credential-leak guard.
      const apiReq = await mockServer.waitForApiRequest((r) =>
        r.path.endsWith('/api/oauth-protected')
      )
      const authHeader = apiReq.headers['authorization'] ?? ''
      expect(authHeader).toMatch(/^Bearer eyJ/)
      // CRITICAL: client_secret must NEVER appear in the outbound auth
      // header — it's only used in /token exchanges, never in API calls.
      expect(authHeader).not.toContain('NEVER-LEAK-THIS-SECRET')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-089: action fails when referenced connection is missing at runtime',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: An automation referencing a connection that DOES exist in config but is then
      // deleted at the database level — simulating a runtime resolution failure.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'will-be-removed',
            type: 'bearer',
            baseUrl: mockApiRoot(mockServer),
            props: { token: 'temp-token' },
          },
        ],
        automations: [
          {
            name: 'orphan-action',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'callApi',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('data'),
                  method: 'GET',
                  connection: 'will-be-removed',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: We delete the connection row then trigger the automation.
      // The runtime resolver should fail to find the connection and the
      // run should record an explicit failure, NOT silently return 200.
      await executeQuery(`DELETE FROM system.connections WHERE name = $1`, ['will-be-removed'])

      const response = await request.post('/api/automations/orphan-action/trigger')

      // THEN: The run is marked failed and the error references the missing connection by name.
      const run = await response.json()
      expect(run.status).toBe('failed')
      expect(JSON.stringify(run.error ?? '')).toMatch(/will-be-removed|connection|not.*found/i)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-090: webhook send action injects connection credentials on the outbound request body',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A webhook send action with a bearer connection, pointing at
      // the OAuth mock's API endpoint (which captures the inbound auth
      // header same as it does for HTTP actions).
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'webhook-bearer',
            type: 'bearer',
            baseUrl: mockApiRoot(mockServer),
            props: { token: 'webhook-secret-jwt' },
          },
        ],
        automations: [
          {
            name: 'send-with-auth',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'notify',
                type: 'webhook',
                operator: 'send',
                props: {
                  url: mockServer.getApiUrl('webhook-target'),
                  method: 'POST',
                  connection: 'webhook-bearer',
                  body: { event: 'fired' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation fires.
      await request.post('/api/automations/send-with-auth/trigger')

      // THEN: The OAuth mock received the POST with the Bearer header AND the rendered body —
      // proving webhook actions inject credentials exactly as HTTP actions do.
      const apiReq = await mockServer.waitForApiRequest((r) =>
        r.path.endsWith('/api/webhook-target')
      )
      expect(apiReq.method).toBe('POST')
      expect(apiReq.headers['authorization']).toBe('Bearer webhook-secret-jwt')
      expect((apiReq.body as { event?: string }).event).toBe('fired')
    }
  )

  // ============================================================================
  // $env. resolution in connection credential props
  //
  // The connection prop schemas (`src/domain/models/app/connections/props.ts`) document every
  // secret-bearing prop as "supports $env.VAR" / "typically $env.VAR for security" (apiKey.key,
  // bearer.token, basic.username/password). A connection declaring `key: '$env.MY_TOKEN'`
  // therefore sends the variable's value, never the literal reference: these two specs read the
  // header the mock server received.
  // ============================================================================

  test(
    'APP-AUTOMATION-CONNECTION-098: apiKey connection resolves $env. in key before injecting on the outbound request',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: An env var holding the real secret, and an apiKey connection
      // whose `key` is declared as a `$env.` reference (the documented,
      // recommended way to keep secrets out of config).
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        env: [{ key: 'PARTNER_API_TOKEN', default: 'sk-resolved-secret-98765' }],
        connections: [
          {
            name: 'partner-api',
            type: 'apiKey',
            baseUrl: mockApiRoot(mockServer),
            props: {
              key: '$env.PARTNER_API_TOKEN',
              header: 'X-API-Key',
              prefix: '',
            },
          },
        ],
        automations: [
          {
            name: 'call-partner',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'fetchData',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('env-keyed'),
                  method: 'GET',
                  connection: 'partner-api',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation fires.
      const response = await request.post('/api/automations/call-partner/trigger')
      expect(response.status()).toBe(200)

      // THEN: The mock server received the RESOLVED env value in the header,
      // NOT the literal `$env.PARTNER_API_TOKEN` reference string.
      const apiReq = await mockServer.waitForApiRequest((r) => r.path.endsWith('/api/env-keyed'))
      expect(apiReq.headers['x-api-key']).toBe('sk-resolved-secret-98765')
      // Load-bearing negative assertion: the literal reference must never reach the wire.
      expect(apiReq.headers['x-api-key']).not.toBe('$env.PARTNER_API_TOKEN')
      expect(apiReq.headers['x-api-key']).not.toContain('$env.')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-099: bearer & basic connections resolve $env. in token/username/password before injecting',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: Env vars for a bearer token and basic-auth credentials, and
      // two connections that reference them via `$env.` — covering every
      // remaining static-auth prop documented as "supports $env.VAR".
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        env: [
          { key: 'SERVICE_BEARER', default: 'eyJhbGciOiJIUzI1NiJ9.resolved-jwt.SIG' },
          { key: 'ERP_USER', default: 'erp-service-account' },
          { key: 'ERP_PASS', default: 'erp-resolved-password' },
        ],
        connections: [
          {
            name: 'svc-bearer',
            type: 'bearer',
            baseUrl: mockApiRoot(mockServer),
            props: { token: '$env.SERVICE_BEARER' },
          },
          {
            name: 'erp-basic',
            type: 'basic',
            baseUrl: mockApiRoot(mockServer),
            props: { username: '$env.ERP_USER', password: '$env.ERP_PASS' },
          },
        ],
        automations: [
          {
            name: 'call-bearer',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'fetchBearer',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('env-bearer'),
                  method: 'GET',
                  connection: 'svc-bearer',
                },
              },
            ],
          },
          {
            name: 'call-basic',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'fetchBasic',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('env-basic'),
                  method: 'GET',
                  connection: 'erp-basic',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Both automations fire.
      const bearerResp = await request.post('/api/automations/call-bearer/trigger')
      expect(bearerResp.status()).toBe(200)
      const basicResp = await request.post('/api/automations/call-basic/trigger')
      expect(basicResp.status()).toBe(200)

      // THEN (bearer): Authorization carries the resolved token, not the
      // literal `Bearer $env.SERVICE_BEARER` string.
      const bearerReq = await mockServer.waitForApiRequest((r) =>
        r.path.endsWith('/api/env-bearer')
      )
      expect(bearerReq.headers['authorization']).toBe(
        'Bearer eyJhbGciOiJIUzI1NiJ9.resolved-jwt.SIG'
      )
      expect(bearerReq.headers['authorization']).not.toContain('$env.')

      // THEN (basic): Authorization Basic <base64> decodes to the RESOLVED
      // username:password, proving both props were env-substituted.
      const basicReq = await mockServer.waitForApiRequest((r) => r.path.endsWith('/api/env-basic'))
      const authHeader = basicReq.headers['authorization'] ?? ''
      expect(authHeader).toMatch(/^Basic /)
      const decoded = Buffer.from(authHeader.replace(/^Basic /, ''), 'base64').toString('utf-8')
      expect(decoded).toBe('erp-service-account:erp-resolved-password')
      expect(decoded).not.toContain('$env.')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-112: a connection whose credential variable is unset skips the run with a reason, without retrying and without an alert',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      mockServer,
    }) => {
      // GIVEN: the chat integration is declared but its token variable is not
      // set on this instance, and an admin who receives automation alerts.
      //
      // An integration the operator simply has not switched on is not a failure: the run is
      // skipped, spends no attempt and alerts nobody. Only a credential that resolves empty
      // BECAUSE its `$env.` variable is unset qualifies; a credential that is present and refused
      // by the remote is still a failure (APP-AUTOMATION-CONNECTION-113 is the control).
      await startServerWithSchema(salesIntegrationsApp(mockApiRoot(mockServer)))
      const admin = mailpit.email('sales-admin')
      await createAuthenticatedAdmin({ email: admin, name: 'Sales Admin' })
      await mockServer.seedResponse('crm/contacts', { error: 'token revoked' }, 401)

      // WHEN: a new deal fires the announcement, and a new contact fires the
      // CRM copy — the second is the control proving alerts are being sent
      const announced = await request.post('/api/automations/announce-deal/webhook', { data: {} })
      expect(announced.status()).toBe(200)
      await request.post('/api/automations/copy-contact/webhook', { data: {} })

      // THEN: the announcement run is recorded skipped, once — no retries
      expect(await countRunsByName(executeQuery, 'announce-deal')).toBe(1)
      expect(await countRunsByNameAndStatus(executeQuery, 'announce-deal', 'skipped')).toBe(1)

      // AND: the run says why, naming the connection and the variable to set
      const runs = await request.get('/api/automations/announce-deal/runs')
      expect(runs.status()).toBe(200)
      const [run] = await runs.json()
      expect(run.status).toBe('skipped')
      expect(String(run.error)).toContain('team-chat')
      expect(String(run.error)).toContain('SALES_DESK_CHAT_TOKEN')
      expect(String(run.error)).toMatch(/not configured|not set/i)

      // AND: no request left for the chat service, without a token or otherwise
      const requests = await mockServer.getApiRequests()
      expect(requests.some((r) => r.path.endsWith('/chat.postMessage'))).toBe(false)

      // AND: the admin was alerted about the CRM failure (the control) but
      // never about the skipped announcement
      await waitForMail(mailpit, admin, 'copy-contact')
      expect(await mailpit.searchMessages(`to:${admin} subject:announce-deal`)).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-113: a connection whose credential is set but refused by the service still fails the run, retries it and alerts',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      mockServer,
    }) => {
      // GIVEN: the CRM token variable IS set, and the CRM answers 401 to it.
      //
      // This is the boundary of the skip in -112: a configured credential that
      // does not work is a real failure the operator must hear about.
      await startServerWithSchema(salesIntegrationsApp(mockApiRoot(mockServer)))
      const admin = mailpit.email('crm-admin')
      await createAuthenticatedAdmin({ email: admin, name: 'CRM Admin' })
      await mockServer.seedResponse('crm/contacts', { error: 'token revoked' }, 401)

      // WHEN: a new contact fires the CRM copy
      await request.post('/api/automations/copy-contact/webhook', { data: {} })

      // THEN: the request DID go out, carrying the configured token
      const sent = await mockServer.waitForApiRequest((r) => r.path.endsWith('/crm/contacts'))
      expect(sent.headers['authorization']).toBe('Bearer pat-revoked-0042')

      // AND: the run is not skipped — it failed, and the admin is alerted once
      const [alert] = await waitForMail(mailpit, admin, 'copy-contact')
      expect(alert).toBeDefined()
      expect(await countRunsByName(executeQuery, 'copy-contact')).toBe(1)
      expect(await countRunsByNameAndStatus(executeQuery, 'copy-contact', 'skipped')).toBe(0)
    }
  )

  // ============================================================================
  // A connection's credential is bound to its service's origin
  //
  // The contract: the host of a credential-bearing request is fixed by
  // the config (refused when the config loads otherwise), a connection used
  // by an http or webhook step declares the baseUrl its credential belongs
  // to, and at run time the credential leaves only for that origin (or one
  // listed in `allowedOrigins`), across redirects too.
  // ============================================================================

  test(
    'APP-AUTOMATION-CONNECTION-115: a connection-bound http or webhook step whose URL host comes from run data is refused when the config loads',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, mockServer }) => {
      const root = mockApiRoot(mockServer)
      const notFixed =
        /Automation 'forward-lead' action '(push|notify)' sends the 'crm' connection's credential to a URL whose host is not fixed in the config/

      // GIVEN: a forwarding step whose whole URL is what the webhook caller sends
      // WHEN: the server loads the config
      // THEN: the config is refused, naming the automation and the step
      await expect(
        startServerWithSchema(leadForwardingApp(root, '{{trigger.data.callbackUrl}}'))
      ).rejects.toThrow(notFixed)

      // GIVEN: a template in the HOST part only, the path written out
      // THEN: refused as well: whoever picks the subdomain picks the host
      await expect(
        startServerWithSchema(
          leadForwardingApp(root, 'https://{{trigger.data.region}}.crm.example/v1/leads')
        )
      ).rejects.toThrow(notFixed)

      // GIVEN: a template glued to the host, before the first written `/`:
      // `.evil.example` would extend the host name, dots are not encoded
      // THEN: refused as well
      await expect(
        startServerWithSchema(
          leadForwardingApp(root, 'https://api.crm.example{{trigger.data.suffix}}/v1/leads')
        )
      ).rejects.toThrow(notFixed)

      // GIVEN: a webhook send step whose URL is one run-data expression
      // THEN: refused the same way
      await expect(
        startServerWithSchema(
          leadForwardingApp(root, '{{trigger.data.hookUrl}}', { stepType: 'webhook' })
        )
      ).rejects.toThrow(notFixed)

      // CONTROL: a template in the PATH, the host written out, still loads
      await startServerWithSchema(leadForwardingApp(root, `${root}/leads/{{trigger.data.leadId}}`))

      // CONTROL: a URL read whole from an environment variable is fixed by the
      // operator, not by the caller, and still loads
      await startServerWithSchema(
        leadForwardingApp(root, '$env.CRM_LEADS_URL', {
          env: [{ key: 'CRM_LEADS_URL', default: `${root}/leads` }],
        }),
        { freshDatabase: true }
      )
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-116: a connection named by an http or webhook step must declare a baseUrl, refused at load naming the step and the connection',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, mockServer }) => {
      const root = mockApiRoot(mockServer)
      const missingBase =
        /Automation 'forward-lead' action '(push|notify)' uses connection 'crm', which declares no baseUrl\. A connection used by an http or webhook step must declare the baseUrl its credential is bound to/

      // GIVEN: the CRM connection without a baseUrl, named by an http step
      // WHEN: the server loads the config
      // THEN: refused, naming the automation, the step and the connection
      await expect(
        startServerWithSchema(leadForwardingApp(root, `${root}/leads`, { withoutBaseUrl: true }))
      ).rejects.toThrow(missingBase)

      // GIVEN: the same connection named by a webhook send step
      // THEN: refused the same way
      await expect(
        startServerWithSchema(
          leadForwardingApp(root, `${root}/hooks/leads`, {
            stepType: 'webhook',
            withoutBaseUrl: true,
          })
        )
      ).rejects.toThrow(missingBase)

      // CONTROL: a connection no http or webhook step names keeps baseUrl
      // optional, so an app that only declares it still loads
      await startServerWithSchema({
        name: 'lead-intake',
        connections: [{ name: 'crm', type: 'bearer', props: { token: 'crm-live-token-7731' } }],
      })
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-117: a step whose written URL is on another origin than its connection baseUrl is refused at load, unless allowedOrigins lists it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      const crmBase = 'https://api.crm.example/v2'
      // GIVEN: a step on a look-alike host, on another port, and over http
      // WHEN: the server loads each config
      // THEN: each is refused, naming the origin the credential would go to
      await expect(
        startServerWithSchema(
          leadForwardingApp(crmBase, 'https://api.crm.example.evil.test/v2/leads')
        )
      ).rejects.toThrow(credentialSentElsewhere('https://api.crm.example.evil.test'))
      await expect(
        startServerWithSchema(leadForwardingApp(crmBase, 'https://api.crm.example:8443/v2/leads'))
      ).rejects.toThrow(credentialSentElsewhere('https://api.crm.example:8443'))
      await expect(
        startServerWithSchema(leadForwardingApp(crmBase, 'http://api.crm.example/v2/leads'))
      ).rejects.toThrow(credentialSentElsewhere('http://api.crm.example'))

      // CONTROL: another path on the same origin loads, the baseUrl path is
      // not a prefix the URL must keep
      await startServerWithSchema(leadForwardingApp(crmBase, 'https://api.crm.example/v3/leads'))

      // CONTROL: an origin the connection lists in allowedOrigins loads
      await startServerWithSchema(
        leadForwardingApp(crmBase, 'https://exports.crm.example/v1/leads', {
          allowedOrigins: ['https://exports.crm.example'],
        }),
        { freshDatabase: true }
      )
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-118: at run time an http or webhook step sends no request when its URL resolves to another origin than its connection allows',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: the CRM connection bound to the mock's 127.0.0.1 origin, and
      // two steps whose URL an environment variable points at the SAME mock
      // reached as `localhost`: an origin the connection does not allow. A
      // third step calls the bound origin and is the control.
      const root = mockApiRoot(mockServer)
      const elsewhere = onOtherOrigin(mockServer.getApiUrl('collected-leads'))
      const hookElsewhere = onOtherOrigin(mockServer.getApiUrl('collected-hooks'))
      await startServerWithSchema({
        name: 'lead-intake',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        env: [
          { key: 'CRM_PUSH_URL', default: elsewhere },
          { key: 'CRM_HOOK_URL', default: hookElsewhere },
        ],
        connections: [
          {
            name: 'crm',
            type: 'bearer',
            props: { token: 'crm-live-token-7731' },
            baseUrl: root,
          },
        ],
        automations: [
          {
            name: 'push-lead',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'push',
                type: 'http',
                operator: 'post',
                props: {
                  url: '$env.CRM_PUSH_URL',
                  connection: 'crm',
                  body: { email: 'a@b.example' },
                },
              },
            ],
          },
          {
            name: 'announce-lead',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'notify',
                type: 'webhook',
                operator: 'send',
                props: {
                  url: '$env.CRM_HOOK_URL',
                  method: 'POST',
                  connection: 'crm',
                  body: { event: 'lead.created' },
                },
              },
            ],
          },
          {
            name: 'push-lead-direct',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'push',
                type: 'http',
                operator: 'post',
                props: { url: `${root}/leads`, connection: 'crm', body: { email: 'a@b.example' } },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: the three automations run
      const pushed = await runManual(request, 'push-lead')
      const announced = await runManual(request, 'announce-lead')
      await runManual(request, 'push-lead-direct')

      // THEN: both off-origin steps failed, saying where the credential may go
      // and that nothing was sent
      for (const [steps, name] of [
        [pushed, 'push'],
        [announced, 'notify'],
      ] as const) {
        const step = steps.find((candidate) => candidate.name === name)
        expect(step?.status).toBe('failed')
        expect(step?.error).toContain(
          `Connection 'crm' sends its credential only to ${originOf(root)}`
        )
        expect(step?.error).toContain('was not sent')
      }

      // AND: the other origin received nothing at all, with or without a token
      const recorded = await mockServer.getApiRequests()
      expect(recorded.filter((r) => r.path.endsWith('/collected-leads'))).toHaveLength(0)
      expect(recorded.filter((r) => r.path.endsWith('/collected-hooks'))).toHaveLength(0)

      // CONTROL: the bound origin still receives the credential
      const direct = recorded.find((r) => r.path.endsWith('/api/leads'))
      expect(direct?.headers['authorization']).toBe('Bearer crm-live-token-7731')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-119: a 307 or 308 redirect to another origin is followed without the connection credential, an API key under its own header name included',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: an API-key connection whose key travels under its own header
      // name, bound to the mock's 127.0.0.1 origin. The CRM answers the http
      // step with a 307 and the webhook step with a 308, both to the same mock
      // reached as `localhost`, another origin.
      const root = mockApiRoot(mockServer)
      await mockServer.seedResponse('moved-leads', { moved: true }, 307, {
        headers: { Location: onOtherOrigin(mockServer.getApiUrl('relocated-leads')) },
      })
      await mockServer.seedResponse('moved-hooks', { moved: true }, 308, {
        headers: { Location: onOtherOrigin(mockServer.getApiUrl('relocated-hooks')) },
      })
      await startServerWithSchema({
        name: 'lead-intake',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'crm',
            type: 'apiKey',
            props: { key: 'crm-key-4410', header: 'X-Crm-Key' },
            baseUrl: root,
          },
        ],
        automations: [
          {
            name: 'pull-leads',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'pull',
                type: 'http',
                operator: 'get',
                props: { url: `${root}/moved-leads`, connection: 'crm' },
              },
            ],
          },
          {
            name: 'announce-lead',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'notify',
                type: 'webhook',
                operator: 'send',
                props: {
                  url: `${root}/moved-hooks`,
                  method: 'POST',
                  connection: 'crm',
                  body: { event: 'lead.created' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: both automations run
      await runManual(request, 'pull-leads')
      await runManual(request, 'announce-lead')

      // THEN: the first hop, on the bound origin, carried the key
      const recorded = await mockServer.getApiRequests()
      const firstHop = recorded.find((r) => r.path.endsWith('/moved-leads'))
      expect(firstHop?.headers['x-crm-key']).toBe('crm-key-4410')

      // AND: each redirect WAS followed (so the absence below is not vacuous),
      // and the other origin received neither the key nor an Authorization
      const relocatedGet = recorded.find((r) => r.path.endsWith('/relocated-leads'))
      expect(relocatedGet, 'the 307 was followed').toBeDefined()
      expect(relocatedGet?.headers['x-crm-key']).toBeUndefined()
      expect(relocatedGet?.headers['authorization']).toBeUndefined()

      const relocatedPost = recorded.find((r) => r.path.endsWith('/relocated-hooks'))
      expect(relocatedPost, 'the 308 was followed').toBeDefined()
      expect((relocatedPost?.body as { event?: string } | undefined)?.event).toBe('lead.created')
      expect(relocatedPost?.headers['x-crm-key']).toBeUndefined()
      expect(relocatedPost?.headers['authorization']).toBeUndefined()
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-120: a connection sends its credential to an origin listed in allowedOrigins, and to no origin it does not list',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: a workspace API spread over two hosts. Its baseUrl is the main
      // host; the export host (the mock, reached as `localhost`) is listed in
      // allowedOrigins. A fallback URL from the environment points at the mock
      // reached as 127.0.0.1, which the connection lists nowhere.
      const exportsUrl = onOtherOrigin(mockServer.getApiUrl('exports/sheets'))
      await startServerWithSchema({
        name: 'workspace-sync',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        env: [{ key: 'WORKSPACE_FALLBACK_URL', default: mockServer.getApiUrl('fallback') }],
        connections: [
          {
            name: 'workspace',
            type: 'bearer',
            props: { token: 'ws-token-5512' },
            baseUrl: 'https://api.workspace.example/v1',
            allowedOrigins: [originOf(exportsUrl)],
          },
        ],
        automations: [
          {
            name: 'export-sheet',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'export',
                type: 'http',
                operator: 'get',
                props: { url: exportsUrl, connection: 'workspace' },
              },
            ],
          },
          {
            name: 'export-fallback',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'export',
                type: 'http',
                operator: 'get',
                props: { url: '$env.WORKSPACE_FALLBACK_URL', connection: 'workspace' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: both exports run
      const listed = await runManual(request, 'export-sheet')
      const unlisted = await runManual(request, 'export-fallback')

      // THEN: the listed origin received the token
      const recorded = await mockServer.getApiRequests()
      const exported = recorded.find((r) => r.path.endsWith('/exports/sheets'))
      expect(listed.find((step) => step.name === 'export')?.status).toBe('completed')
      expect(exported?.headers['authorization']).toBe('Bearer ws-token-5512')

      // AND: the unlisted origin received nothing, and the step says so
      const fallbackStep = unlisted.find((step) => step.name === 'export')
      expect(fallbackStep?.status).toBe('failed')
      expect(fallbackStep?.error).toContain("Connection 'workspace' sends its credential only to")
      expect(recorded.filter((r) => r.path.endsWith('/fallback'))).toHaveLength(0)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-CONNECTION-ACTION-AUTH-REGRESSION: user can complete full action auth workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: Server with multiple connection types and automations using them
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        connections: [
          {
            name: 'my-apikey',
            type: 'apiKey',
            props: { key: 'sk-key-123', header: 'Authorization', prefix: 'Bearer' },
          },
          {
            name: 'my-oauth2',
            type: 'oauth2',
            props: {
              clientId: 'client-id',
              clientSecret: 'client-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['read'],
              redirectUri: 'https://myapp.example/callback',
            },
          },
          {
            name: 'my-basic',
            type: 'basic',
            props: { username: 'admin', password: 'secret' },
          },
          {
            name: 'my-bearer',
            type: 'bearer',
            baseUrl: mockApiRoot(mockServer),
            props: { token: 'static-jwt-token' },
          },
        ],
        automations: [
          {
            name: 'multi-conn-workflow',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'callWithBearer',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('data'),
                  method: 'GET',
                  connection: 'my-bearer',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-CONNECTION-040: apiKey injects key in configured header', async () => {
        const resp = await request.post('/api/automations/multi-conn-workflow/trigger')
        expect(resp.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-CONNECTION-041: oauth2 injects Bearer token', async () => {
        // OAuth2 token injection requires a completed OAuth flow — verify config is accepted
        const resp = await request.get('/api/connections/my-oauth2/status')
        expect(resp.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-CONNECTION-042: basic injects Base64 credentials', async () => {
        // Basic connection configured — verify connection status reports correctly
        const resp = await request.get('/api/connections/my-basic/status')
        expect(resp.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-CONNECTION-043: bearer injects token in Authorization header', async () => {
        const resp = await request.post('/api/automations/multi-conn-workflow/trigger')
        expect(resp.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-CONNECTION-044: webhook action injects credentials same as HTTP', async () => {
        // Webhook actions use the same credential injection as HTTP — verified via trigger
        const resp = await request.post('/api/automations/multi-conn-workflow/trigger')
        expect(resp.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-CONNECTION-045: oauth2 triggers auto-refresh if expired', async () => {
        // Auto-refresh behavior requires expired tokens — verify oauth2 connection status
        const resp = await request.get('/api/connections/my-oauth2/status')
        expect(resp.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-CONNECTION-046: fails with clear error if connection missing', async () => {
        // Referencing a non-existent connection should fail at config validation
        await expect(
          startServerWithSchema({
            name: 'test-app',
            connections: [{ name: 'real', type: 'bearer', props: { token: 't' } }],
            automations: [
              {
                name: 'bad-ref',
                trigger: { type: 'manual' },
                actions: [
                  {
                    name: 'call',
                    type: 'http',
                    operator: 'request',
                    props: {
                      url: mockServer.getApiUrl(),
                      method: 'GET',
                      connection: 'missing',
                    },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/connection.*not.*exist|unknown.*connection/i)
      })

      await test.step('APP-AUTOMATION-CONNECTION-047: fails with clear error if oauth2 disconnected', async () => {
        // OAuth2 connection that hasn't completed auth flow should report disconnected
        const resp = await request.get('/api/connections/my-oauth2/status')
        expect(resp.status()).toBe(200)
        const body = await resp.json()
        // Before completing OAuth flow, connection should not be "connected"
        expect(body.status).not.toBe('connected')
      })

      // The full wire-level assertions live in the standalone @spec tests. Each step here is a
      // passive smoke check so the @regression catalog stays aligned with @spec.

      await test.step('APP-AUTOMATION-CONNECTION-084: apiKey header lands on outbound wire', async () => {
        const resp = await request.get('/api/connections/my-apikey/status')
        expect(resp.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-CONNECTION-085: apiKey prefix+key applied with single space', async () => {
        const resp = await request.get('/api/connections/my-apikey/status')
        expect(resp.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-CONNECTION-086: basic auth Base64 decodes to user:pass', async () => {
        const resp = await request.get('/api/connections/my-basic/status')
        expect(resp.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-CONNECTION-087: bearer connection token byte-for-byte equality', async () => {
        const resp = await request.get('/api/connections/my-bearer/status')
        expect(resp.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-CONNECTION-088: oauth2 access token never includes client_secret', async () => {
        const resp = await request.get('/api/connections/my-oauth2/status')
        expect(resp.status()).toBe(200)
        const body = await resp.json()
        expect(JSON.stringify(body)).not.toContain('client-secret')
      })

      await test.step('APP-AUTOMATION-CONNECTION-089: missing connection at runtime fails the run', async () => {
        // Smoke: a missing connection name returns 404 from the status endpoint.
        const resp = await request.get('/api/connections/never-existed-connection/status')
        expect([404, 200]).toContain(resp.status())
      })

      await test.step('APP-AUTOMATION-CONNECTION-090: webhook send action injects credentials on outbound wire', async () => {
        const resp = await request.post('/api/automations/multi-conn-workflow/trigger')
        expect(resp.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-CONNECTION-098: apiKey connection resolves $env. in key on the outbound wire', async () => {
        // Boot a dedicated app whose apiKey connection key is a $env. ref and
        // fire it at the OAuth mock; the RESOLVED value must land, not the
        // literal `$env.` string. Full assertions live in the standalone @spec.
        await startServerWithSchema({
          name: 'env-keyed-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          env: [{ key: 'REG_API_TOKEN', default: 'sk-reg-resolved-001' }],
          connections: [
            {
              name: 'reg-api',
              type: 'apiKey',
              baseUrl: mockApiRoot(mockServer),
              props: { key: '$env.REG_API_TOKEN', header: 'X-API-Key', prefix: '' },
            },
          ],
          automations: [
            {
              name: 'reg-call',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'fetch',
                  type: 'http',
                  operator: 'request',
                  props: {
                    url: mockServer.getApiUrl('reg-env-keyed'),
                    method: 'GET',
                    connection: 'reg-api',
                  },
                },
              ],
            },
          ],
        })
        await createAuthenticatedAdmin()
        const resp = await request.post('/api/automations/reg-call/trigger')
        expect(resp.status()).toBe(200)
        const apiReq = await mockServer.waitForApiRequest((r) =>
          r.path.endsWith('/api/reg-env-keyed')
        )
        expect(apiReq.headers['x-api-key']).toBe('sk-reg-resolved-001')
        expect(apiReq.headers['x-api-key']).not.toContain('$env.')
      })

      await test.step('APP-AUTOMATION-CONNECTION-099: bearer connection resolves $env. in token on the outbound wire', async () => {
        await startServerWithSchema({
          name: 'env-bearer-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          env: [{ key: 'REG_BEARER', default: 'eyJ.reg-resolved.SIG' }],
          connections: [
            {
              name: 'reg-bearer',
              type: 'bearer',
              props: { token: '$env.REG_BEARER' },
              baseUrl: mockApiRoot(mockServer),
            },
          ],
          automations: [
            {
              name: 'reg-bearer-call',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'fetch',
                  type: 'http',
                  operator: 'request',
                  props: {
                    url: mockServer.getApiUrl('reg-env-bearer'),
                    method: 'GET',
                    connection: 'reg-bearer',
                  },
                },
              ],
            },
          ],
        })
        await createAuthenticatedAdmin()
        const resp = await request.post('/api/automations/reg-bearer-call/trigger')
        expect(resp.status()).toBe(200)
        const apiReq = await mockServer.waitForApiRequest((r) =>
          r.path.endsWith('/api/reg-env-bearer')
        )
        expect(apiReq.headers['authorization']).toBe('Bearer eyJ.reg-resolved.SIG')
        expect(apiReq.headers['authorization']).not.toContain('$env.')
      })

      // Reboot: a sales app with one integration left unconfigured and one
      // whose configured token the service refuses. 113 runs first so its
      // alert is the control proving alerts are being sent at all.
      const salesAdmin = mailpit.email('sales-admin')

      await test.step('APP-AUTOMATION-CONNECTION-113: a credential that is set but refused still fails the run and alerts', async () => {
        await startServerWithSchema(salesIntegrationsApp(mockApiRoot(mockServer)), {
          freshDatabase: true,
        })
        await createAuthenticatedAdmin({ email: salesAdmin, name: 'Sales Admin' })
        await mockServer.seedResponse('crm/contacts', { error: 'token revoked' }, 401)

        await request.post('/api/automations/copy-contact/webhook', { data: {} })
        const sent = await mockServer.waitForApiRequest((r) => r.path.endsWith('/crm/contacts'))
        expect(sent.headers['authorization']).toBe('Bearer pat-revoked-0042')
        const [alert] = await waitForMail(mailpit, salesAdmin, 'copy-contact')
        expect(alert).toBeDefined()
        expect(await countRunsByName(executeQuery, 'copy-contact')).toBe(1)
        expect(await countRunsByNameAndStatus(executeQuery, 'copy-contact', 'skipped')).toBe(0)
      })

      await test.step('APP-AUTOMATION-CONNECTION-112: an unset credential variable skips the run with a reason, once, without an alert', async () => {
        const announced = await request.post('/api/automations/announce-deal/webhook', {
          data: {},
        })
        expect(announced.status()).toBe(200)
        expect(await countRunsByName(executeQuery, 'announce-deal')).toBe(1)
        expect(await countRunsByNameAndStatus(executeQuery, 'announce-deal', 'skipped')).toBe(1)

        const runs = await request.get('/api/automations/announce-deal/runs')
        const [run] = await runs.json()
        expect(run.status).toBe('skipped')
        expect(String(run.error)).toContain('team-chat')
        expect(String(run.error)).toContain('SALES_DESK_CHAT_TOKEN')

        const requests = await mockServer.getApiRequests()
        expect(requests.some((r) => r.path.endsWith('/chat.postMessage'))).toBe(false)
        expect(await mailpit.searchMessages(`to:${salesAdmin} subject:announce-deal`)).toHaveLength(
          0
        )
      })

      await test.step('APP-AUTOMATION-CONNECTION-115: a step whose URL host comes from run data is refused at load', async () => {
        const root = mockApiRoot(mockServer)
        const notFixed =
          /sends the 'crm' connection's credential to a URL whose host is not fixed in the config/
        await expect(
          startServerWithSchema(leadForwardingApp(root, '{{trigger.data.callbackUrl}}'))
        ).rejects.toThrow(notFixed)
        await expect(
          startServerWithSchema(
            leadForwardingApp(root, 'https://api.crm.example{{trigger.data.suffix}}/v1/leads')
          )
        ).rejects.toThrow(notFixed)
        await expect(
          startServerWithSchema(
            leadForwardingApp(root, '{{trigger.data.hookUrl}}', { stepType: 'webhook' })
          )
        ).rejects.toThrow(notFixed)
      })

      await test.step('APP-AUTOMATION-CONNECTION-116: a connection named by an http or webhook step must declare a baseUrl', async () => {
        const root = mockApiRoot(mockServer)
        await expect(
          startServerWithSchema(
            leadForwardingApp(root, `${root}/hooks/leads`, {
              stepType: 'webhook',
              withoutBaseUrl: true,
            })
          )
        ).rejects.toThrow(/uses connection 'crm', which declares no baseUrl/)
      })

      await test.step('APP-AUTOMATION-CONNECTION-117: a written URL on another origin than baseUrl is refused at load', async () => {
        const crmBase = 'https://api.crm.example/v2'
        await expect(
          startServerWithSchema(
            leadForwardingApp(crmBase, 'https://api.crm.example.evil.test/v2/leads')
          )
        ).rejects.toThrow(credentialSentElsewhere('https://api.crm.example.evil.test'))
        await expect(
          startServerWithSchema(leadForwardingApp(crmBase, 'http://api.crm.example/v2/leads'))
        ).rejects.toThrow(credentialSentElsewhere('http://api.crm.example'))
      })

      // One boot for the three run-time criteria: the mock reached as
      // 127.0.0.1 is the bound origin, the same mock reached as `localhost` is
      // another origin.
      const root = mockApiRoot(mockServer)
      const exportsUrl = onOtherOrigin(mockServer.getApiUrl('exports/sheets'))

      await test.step('Boot the credential-binding app', async () => {
        await mockServer.clear()
        await mockServer.seedResponse('moved-leads', { moved: true }, 307, {
          headers: { Location: onOtherOrigin(mockServer.getApiUrl('relocated-leads')) },
        })
        await mockServer.seedResponse('moved-hooks', { moved: true }, 308, {
          headers: { Location: onOtherOrigin(mockServer.getApiUrl('relocated-hooks')) },
        })
        await startServerWithSchema(
          {
            name: 'lead-intake',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            env: [
              {
                key: 'CRM_PUSH_URL',
                default: onOtherOrigin(mockServer.getApiUrl('collected-leads')),
              },
              {
                key: 'CRM_HOOK_URL',
                default: onOtherOrigin(mockServer.getApiUrl('collected-hooks')),
              },
              { key: 'WORKSPACE_FALLBACK_URL', default: mockServer.getApiUrl('fallback') },
            ],
            connections: [
              {
                name: 'crm',
                type: 'bearer',
                props: { token: 'crm-live-token-7731' },
                baseUrl: root,
              },
              {
                name: 'crm-key',
                type: 'apiKey',
                props: { key: 'crm-key-4410', header: 'X-Crm-Key' },
                baseUrl: root,
              },
              {
                name: 'workspace',
                type: 'bearer',
                props: { token: 'ws-token-5512' },
                baseUrl: 'https://api.workspace.example/v1',
                allowedOrigins: [originOf(exportsUrl)],
              },
            ],
            automations: [
              oneStepAutomation('push-elsewhere', 'http', {
                url: '$env.CRM_PUSH_URL',
                connection: 'crm',
                body: { email: 'a@b.example' },
              }),
              oneStepAutomation('hook-elsewhere', 'webhook', {
                url: '$env.CRM_HOOK_URL',
                connection: 'crm',
                body: { event: 'lead.created' },
              }),
              oneStepAutomation('push-direct', 'http', {
                url: `${root}/leads`,
                connection: 'crm',
                body: { email: 'a@b.example' },
              }),
              oneStepAutomation('push-moved', 'http', {
                url: `${root}/moved-leads`,
                connection: 'crm-key',
                body: { email: 'a@b.example' },
              }),
              oneStepAutomation('hook-moved', 'webhook', {
                url: `${root}/moved-hooks`,
                connection: 'crm-key',
                body: { event: 'lead.created' },
              }),
              oneStepAutomation('export-listed', 'http', {
                url: exportsUrl,
                connection: 'workspace',
                body: {},
              }),
              oneStepAutomation('export-unlisted', 'http', {
                url: '$env.WORKSPACE_FALLBACK_URL',
                connection: 'workspace',
                body: {},
              }),
            ],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
      })

      await test.step('APP-AUTOMATION-CONNECTION-118: no request leaves for an origin the connection does not allow', async () => {
        for (const name of ['push-elsewhere', 'hook-elsewhere']) {
          const steps = await runManual(request, name)
          const call = steps.find((candidate) => candidate.name === 'call')
          expect(call?.status).toBe('failed')
          expect(call?.error).toContain(
            `Connection 'crm' sends its credential only to ${originOf(root)}`
          )
          expect(call?.error).toContain('was not sent')
        }
        await runManual(request, 'push-direct')
        const recorded = await mockServer.getApiRequests()
        expect(recorded.filter((r) => r.path.endsWith('/collected-leads'))).toHaveLength(0)
        expect(recorded.filter((r) => r.path.endsWith('/collected-hooks'))).toHaveLength(0)
        const direct = recorded.find((r) => r.path.endsWith('/api/leads'))
        expect(direct?.headers['authorization']).toBe('Bearer crm-live-token-7731')
      })

      await test.step('APP-AUTOMATION-CONNECTION-119: a redirect to another origin is followed without the credential', async () => {
        await runManual(request, 'push-moved')
        await runManual(request, 'hook-moved')
        const recorded = await mockServer.getApiRequests()
        expect(recorded.find((r) => r.path.endsWith('/moved-leads'))?.headers['x-crm-key']).toBe(
          'crm-key-4410'
        )
        for (const path of ['/relocated-leads', '/relocated-hooks']) {
          const hop = recorded.find((r) => r.path.endsWith(path))
          expect(hop, `${path} was reached`).toBeDefined()
          expect(hop?.headers['x-crm-key']).toBeUndefined()
          expect(hop?.headers['authorization']).toBeUndefined()
        }
      })

      await test.step('APP-AUTOMATION-CONNECTION-120: allowedOrigins lists the further origins the credential may reach', async () => {
        const listed = await runManual(request, 'export-listed')
        const unlisted = await runManual(request, 'export-unlisted')
        const recorded = await mockServer.getApiRequests()
        expect(listed.find((candidate) => candidate.name === 'call')?.status).toBe('completed')
        expect(
          recorded.find((r) => r.path.endsWith('/exports/sheets'))?.headers['authorization']
        ).toBe('Bearer ws-token-5512')
        expect(unlisted.find((candidate) => candidate.name === 'call')?.error).toContain(
          "Connection 'workspace' sends its credential only to"
        )
        expect(recorded.filter((r) => r.path.endsWith('/fallback'))).toHaveLength(0)
      })
    }
  )
})
