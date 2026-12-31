/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, expireAppTokenForConnection, countRunsByName } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { MockApiRequest } from '@/specs/fixtures/mock-server'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the token exchange connection
 *
 * Source: docs/user-stories/as-developer/automations/connections/token-exchange.md
 * User Story: US-AUTOMATIONS-CONNECTIONS-TOKEN-EXCHANGE
 * Decision: DEC-158
 *
 * The token endpoint is a seeded mock API path, not the OAuth2 mock: the whole
 * point of this connection type is an endpoint that is NOT an OAuth2 token
 * endpoint, with its own request and answer shapes. Token requests and API
 * calls therefore land in the same recorded list and are told apart by path.
 */

const TOKEN_PATH = 'v1/auth/token'
const API_PATH = 'v1/payables'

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

const tokenRequests = (requests: readonly MockApiRequest[]) =>
  requests.filter((recorded) => recorded.path.endsWith(TOKEN_PATH))

const apiCalls = (requests: readonly MockApiRequest[]) =>
  requests.filter((recorded) => recorded.path.endsWith(API_PATH))

/** A payables export through a Spendesk-like token exchange. */
const spendeskApp = (
  mock: { getApiUrl: (path: string) => string },
  props: Record<string, string> = {}
): AppEncoded => ({
  name: 'atelier-marceau',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  connections: [
    {
      name: 'spendesk',
      type: 'tokenExchange',
      baseUrl: mock.getApiUrl('v1'),
      props: {
        tokenUrl: mock.getApiUrl(TOKEN_PATH),
        body: { client_id: 'atelier-spendesk-id', client_secret: 'atelier-spendesk-secret' },
        ...props,
      },
    },
  ],
  automations: [
    {
      name: 'export-payables',
      trigger: { type: 'manual' },
      actions: [
        {
          name: 'fetch',
          type: 'http',
          operator: 'get',
          props: { url: mock.getApiUrl(API_PATH), connection: 'spendesk' },
        },
      ],
    },
  ],
})

test.describe('US-AUTOMATIONS-CONNECTIONS-TOKEN-EXCHANGE: Trade a Stored Credential for a Short-Lived Token', () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-CONNECTION-TOKEN-EXCHANGE-001: should post the credential as JSON to tokenUrl on the first call and send the returned token as a bearer',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A token endpoint answering the credential with a 20-minute token
      await mockServer.seedResponse(TOKEN_PATH, {
        access_token: 'spk_live_atelier_7Hq2',
        expires_in: 1200,
      })
      await startServerWithSchema(spendeskApp(mockServer))
      await createAuthenticatedAdmin()

      // WHEN: The export runs
      const steps = await runAutomation(request, 'export-payables')

      // THEN: The credential was posted as JSON, and the call carried the token
      const recorded = await mockServer.getApiRequests()
      const [tokenRequest] = tokenRequests(recorded)
      expect(tokenRequest?.method).toBe('POST')
      expect(tokenRequest?.headers['content-type']).toContain('application/json')
      expect(tokenRequest?.body).toEqual({
        client_id: 'atelier-spendesk-id',
        client_secret: 'atelier-spendesk-secret',
      })
      const fetchStep = steps.find((step) => step.name === 'fetch')
      expect(fetchStep?.status, fetchStep?.error).toBe('completed')
      expect(apiCalls(recorded)[0]?.headers['authorization']).toBe('Bearer spk_live_atelier_7Hq2')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-TOKEN-EXCHANGE-002: should reuse a valid token so a second run makes no new token request',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A token valid for 20 minutes, already obtained by a first run
      await mockServer.seedResponse(TOKEN_PATH, {
        access_token: 'spk_live_atelier_7Hq2',
        expires_in: 1200,
      })
      await startServerWithSchema(spendeskApp(mockServer))
      await createAuthenticatedAdmin()
      await runAutomation(request, 'export-payables')

      // WHEN: The export runs again a moment later
      await runAutomation(request, 'export-payables')

      // THEN: The token endpoint was asked once, and both calls carried the token
      const recorded = await mockServer.getApiRequests()
      expect(tokenRequests(recorded)).toHaveLength(1)
      expect(apiCalls(recorded).map((call) => call.headers['authorization'])).toEqual([
        'Bearer spk_live_atelier_7Hq2',
        'Bearer spk_live_atelier_7Hq2',
      ])
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-TOKEN-EXCHANGE-003: should honour a form body, a nested token path and a custom header without prefix',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A back-office whose token endpoint takes a form and nests its
      // answer, and whose API reads the token from its own header, bare
      await mockServer.seedResponse(TOKEN_PATH, {
        data: { token: 'bo-4f1c-atelier', ttl: 900 },
      })
      await startServerWithSchema(
        spendeskApp(mockServer, {
          bodyType: 'form',
          tokenPath: 'data.token',
          expiresInPath: 'data.ttl',
          header: 'X-Auth-Token',
          prefix: '',
        })
      )
      await createAuthenticatedAdmin()

      // WHEN: The export runs
      await runAutomation(request, 'export-payables')

      // THEN: The credential travelled as a form, and the bare token was read
      // from the nested path into the declared header
      const recorded = await mockServer.getApiRequests()
      const [tokenRequest] = tokenRequests(recorded)
      expect(tokenRequest?.headers['content-type']).toContain('application/x-www-form-urlencoded')
      expect(new URLSearchParams(tokenRequest?.rawBody).get('client_id')).toBe(
        'atelier-spendesk-id'
      )
      const [call] = apiCalls(recorded)
      expect(call?.headers['x-auth-token']).toBe('bo-4f1c-atelier')
      expect(call?.headers['authorization']).toBeUndefined()
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-TOKEN-EXCHANGE-004: should replace a token past its expiry with a new token request before the call',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: A first token, served once, then a second one; the first run
      // obtained the first token, which has since expired
      await mockServer.seedResponse(
        TOKEN_PATH,
        { access_token: 'spk_first', expires_in: 1200 },
        200,
        { once: true }
      )
      await mockServer.seedResponse(TOKEN_PATH, { access_token: 'spk_second', expires_in: 1200 })
      await startServerWithSchema(spendeskApp(mockServer))
      await createAuthenticatedAdmin()
      await runAutomation(request, 'export-payables')
      expect(await expireAppTokenForConnection(executeQuery, 'spendesk')).toBe(true)

      // WHEN: The export runs again
      await runAutomation(request, 'export-payables')

      // THEN: A second token was requested and the second call carried it
      const recorded = await mockServer.getApiRequests()
      expect(tokenRequests(recorded)).toHaveLength(2)
      expect(apiCalls(recorded).map((call) => call.headers['authorization'])).toEqual([
        'Bearer spk_first',
        'Bearer spk_second',
      ])
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-TOKEN-EXCHANGE-005: should fail the step naming the connection when the token request is refused, and not call the API',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A token endpoint refusing the credential
      await mockServer.seedResponse(TOKEN_PATH, { error: 'invalid_client' }, 401)
      await startServerWithSchema(spendeskApp(mockServer))
      await createAuthenticatedAdmin()

      // WHEN: The export runs
      const steps = await runAutomation(request, 'export-payables')

      // THEN: The exchange was attempted, the step failed naming the
      // connection, and the API was never called without a token
      const recorded = await mockServer.getApiRequests()
      expect(tokenRequests(recorded)).toHaveLength(1)
      const fetchStep = steps.find((step) => step.name === 'fetch')
      expect(fetchStep?.status).toBe('failed')
      expect(fetchStep?.error).toContain('spendesk')
      expect(apiCalls(recorded)).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-TOKEN-EXCHANGE-006: should skip the run, naming the connection and the variable, when the credential reads a variable that is not set',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: A token exchange whose client secret is declared as a variable
      // this instance does not set
      await mockServer.seedResponse(TOKEN_PATH, {
        access_token: 'spk_live_atelier_7Hq2',
        expires_in: 1200,
      })
      const app = spendeskApp(mockServer)
      await startServerWithSchema({
        ...app,
        env: [{ key: 'SPENDESK_SECRET_NOT_PROVISIONED', required: false }],
        connections: [
          {
            name: 'spendesk',
            type: 'tokenExchange',
            baseUrl: mockServer.getApiUrl('v1'),
            props: {
              tokenUrl: mockServer.getApiUrl(TOKEN_PATH),
              body: {
                client_id: 'atelier-spendesk-id',
                client_secret: '$env.SPENDESK_SECRET_NOT_PROVISIONED',
              },
            },
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The export runs
      const trigger = await request.post('/api/automations/export-payables/trigger')
      expect(trigger.status()).toBe(200)
      const { id } = (await trigger.json()) as { readonly id: string }

      // THEN: The run is recorded skipped, naming the connection and the variable
      const detail = await request.get(`/api/automations/runs/${id}`)
      expect(detail.status()).toBe(200)
      const run = (await detail.json()) as { readonly status: string; readonly error?: string }
      expect(run.status).toBe('skipped')
      expect(run.error).toBe(
        'Connection "spendesk" is not configured: SPENDESK_SECRET_NOT_PROVISIONED is not set'
      )

      // THEN: It ran once, and nothing reached the token endpoint or the API
      expect(await countRunsByName(executeQuery, 'export-payables')).toBe(1)
      const recorded = await mockServer.getApiRequests()
      expect(tokenRequests(recorded)).toHaveLength(0)
      expect(apiCalls(recorded)).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-TOKEN-EXCHANGE-007: should not re-send the credential when the token endpoint redirects it to another origin, and fail the step naming the connection',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A token endpoint that answers the credential with a 307 to the
      // same mock reached as `localhost`, another origin. That origin would
      // answer with a valid token, so a client that follows the redirect with
      // its body would complete the exchange there.
      const movedPath = 'v1/auth/moved-token'
      const otherOriginTokenUrl = mockServer
        .getApiUrl(TOKEN_PATH)
        .replace('://127.0.0.1:', '://localhost:')
      await mockServer.seedResponse(movedPath, { moved: true }, 307, {
        headers: { Location: otherOriginTokenUrl },
      })
      await mockServer.seedResponse(TOKEN_PATH, {
        access_token: 'spk_live_atelier_7Hq2',
        expires_in: 1200,
      })
      await startServerWithSchema(
        spendeskApp(mockServer, { tokenUrl: mockServer.getApiUrl(movedPath) })
      )
      await createAuthenticatedAdmin()

      // WHEN: The export runs
      const steps = await runAutomation(request, 'export-payables')

      // THEN: The credential went to the declared token endpoint once, and
      // never to the origin the redirect named
      const recorded = await mockServer.getApiRequests()
      expect(recorded.filter((r) => r.path.endsWith(movedPath))).toHaveLength(1)
      expect(tokenRequests(recorded)).toHaveLength(0)

      // THEN: The step failed naming the connection and the redirect, and the
      // API was never called
      const fetchStep = steps.find((step) => step.name === 'fetch')
      expect(fetchStep?.status).toBe('failed')
      expect(fetchStep?.error).toContain('spendesk')
      expect(fetchStep?.error).toMatch(/redirected to another origin/i)
      expect(apiCalls(recorded)).toHaveLength(0)
    }
  )

  // ─── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-CONNECTION-TOKEN-EXCHANGE-REGRESSION: an automation can call an API whose token is exchanged for a stored credential',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      await test.step('APP-AUTOMATION-CONNECTION-TOKEN-EXCHANGE-005: Fail on a refused credential', async () => {
        await mockServer.seedResponse(TOKEN_PATH, { error: 'invalid_client' }, 401, { once: true })
        await startServerWithSchema(spendeskApp(mockServer))
        await createAuthenticatedAdmin()
        const steps = await runAutomation(request, 'export-payables')
        expect(steps.find((step) => step.name === 'fetch')?.status).toBe('failed')
        expect(apiCalls(await mockServer.getApiRequests())).toHaveLength(0)
      })

      await test.step('APP-AUTOMATION-CONNECTION-TOKEN-EXCHANGE-001: Exchange the credential', async () => {
        await mockServer.seedResponse(
          TOKEN_PATH,
          { access_token: 'spk_first', expires_in: 1200 },
          200,
          { once: true }
        )
        await mockServer.seedResponse(TOKEN_PATH, { access_token: 'spk_second', expires_in: 1200 })
        await runAutomation(request, 'export-payables')
        const [call] = apiCalls(await mockServer.getApiRequests())
        expect(call?.headers['authorization']).toBe('Bearer spk_first')
      })

      await test.step('APP-AUTOMATION-CONNECTION-TOKEN-EXCHANGE-002: Reuse the valid token', async () => {
        await runAutomation(request, 'export-payables')
        const calls = apiCalls(await mockServer.getApiRequests())
        expect(calls[1]?.headers['authorization']).toBe('Bearer spk_first')
      })

      await test.step('APP-AUTOMATION-CONNECTION-TOKEN-EXCHANGE-004: Replace an expired token', async () => {
        expect(await expireAppTokenForConnection(executeQuery, 'spendesk')).toBe(true)
        await runAutomation(request, 'export-payables')
        const calls = apiCalls(await mockServer.getApiRequests())
        expect(calls[2]?.headers['authorization']).toBe('Bearer spk_second')
      })

      await test.step('APP-AUTOMATION-CONNECTION-TOKEN-EXCHANGE-003: Honour a form body and a custom header', async () => {
        await mockServer.clear()
        await mockServer.seedResponse(TOKEN_PATH, { data: { token: 'bo-4f1c-atelier', ttl: 900 } })
        const app = spendeskApp(mockServer, {
          bodyType: 'form',
          tokenPath: 'data.token',
          header: 'X-Auth-Token',
          prefix: '',
        })
        // A second exchange whose secret is not provisioned, for -006 below.
        await startServerWithSchema({
          ...app,
          env: [{ key: 'SPENDESK_SECRET_NOT_PROVISIONED', required: false }],
          connections: [
            ...(app.connections ?? []),
            {
              name: 'spendesk-pending',
              type: 'tokenExchange',
              baseUrl: mockServer.getApiUrl('v1'),
              props: {
                tokenUrl: mockServer.getApiUrl(TOKEN_PATH),
                body: {
                  client_id: 'atelier-spendesk-id',
                  client_secret: '$env.SPENDESK_SECRET_NOT_PROVISIONED',
                },
              },
            },
          ],
          automations: [
            ...(app.automations ?? []),
            {
              name: 'export-payables-pending',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'fetch',
                  type: 'http',
                  operator: 'get',
                  props: { url: mockServer.getApiUrl(API_PATH), connection: 'spendesk-pending' },
                },
              ],
            },
          ],
        })
        await createAuthenticatedAdmin()
        await runAutomation(request, 'export-payables')
        const [call] = apiCalls(await mockServer.getApiRequests())
        expect(call?.headers['x-auth-token']).toBe('bo-4f1c-atelier')
      })

      await test.step('APP-AUTOMATION-CONNECTION-TOKEN-EXCHANGE-006: should skip the run, naming the connection and the variable, when the credential reads a variable that is not set', async () => {
        await mockServer.clear()
        const trigger = await request.post('/api/automations/export-payables-pending/trigger')
        expect(trigger.status()).toBe(200)
        const { id } = (await trigger.json()) as { readonly id: string }
        const run = (await (await request.get(`/api/automations/runs/${id}`)).json()) as {
          readonly status: string
          readonly error?: string
        }
        expect(run.status).toBe('skipped')
        expect(run.error).toBe(
          'Connection "spendesk-pending" is not configured: SPENDESK_SECRET_NOT_PROVISIONED is not set'
        )
        expect(await countRunsByName(executeQuery, 'export-payables-pending')).toBe(1)
        const recorded = await mockServer.getApiRequests()
        expect(tokenRequests(recorded)).toHaveLength(0)
        expect(apiCalls(recorded)).toHaveLength(0)
      })

      await test.step('APP-AUTOMATION-CONNECTION-TOKEN-EXCHANGE-007: Never re-send the credential to the origin a redirect names', async () => {
        await mockServer.clear()
        const movedPath = 'v1/auth/moved-token'
        await mockServer.seedResponse(movedPath, { moved: true }, 307, {
          headers: {
            Location: mockServer.getApiUrl(TOKEN_PATH).replace('://127.0.0.1:', '://localhost:'),
          },
        })
        await mockServer.seedResponse(TOKEN_PATH, { access_token: 'spk_moved', expires_in: 1200 })
        await startServerWithSchema(
          spendeskApp(mockServer, { tokenUrl: mockServer.getApiUrl(movedPath) })
        )
        await createAuthenticatedAdmin()
        const steps = await runAutomation(request, 'export-payables')
        const recorded = await mockServer.getApiRequests()
        expect(recorded.filter((r) => r.path.endsWith(movedPath))).toHaveLength(1)
        expect(tokenRequests(recorded)).toHaveLength(0)
        expect(steps.find((step) => step.name === 'fetch')?.error).toMatch(
          /spendesk.*redirected to another origin/i
        )
        expect(apiCalls(recorded)).toHaveLength(0)
      })
    }
  )
})
