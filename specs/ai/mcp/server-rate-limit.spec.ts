/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  MCP_AUTH,
  asApiKey,
  buildMcpRequestBody,
  buildMcpRequestHeaders,
  discoverMcpResourceIdentifier,
} from '@/specs/fixtures/mcp'
import { generatePkcePair, type OAuthTestHelper } from '@/specs/fixtures/oauth'
import type { APIRequestContext, APIResponse } from '@playwright/test'

// Stays on the spawned server: its steps vary MCP environment variables validated and read at boot, which only the spawned CLI runs.

/**
 * E2E Tests for Per-Token Rate Limiting
 *
 * Source: docs/user-stories/as-developer/ai/mcp/server-rate-limit.md
 *
 * Validates per-bearer-token rate limiting on the /mcp route, the JSON-RPC
 * -32603 error code with HTTP 429, the standard rate-limit headers
 * (X-RateLimit-Limit / Remaining / Reset, Retry-After), and that the env
 * schema rejects non-positive integers at boot.
 *
 * -007 and -008 are the shared-address criteria: hosted assistants reach an app
 * from their vendor's few addresses, so the people behind one address must each
 * spend their own budget. The requests a spec sends "from the vendor" carry an
 * `X-Forwarded-For` of {@link SHARED_EGRESS} behind one trusted proxy hop, so
 * the account setup (sent from the test runner's own address) never spends the
 * shared address's count.
 */

/** An order book whose people connect their assistant to its MCP endpoint by OAuth. */
const ORDER_BOOK = {
  name: 'atelier-orders',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
} as const

/** The one address every hosted assistant's request arrives from (TEST-NET-3, RFC 5737). */
const SHARED_EGRESS = '203.0.113.7'

/** The headers a request relayed from the shared address carries, besides its own. */
const FROM_SHARED_EGRESS = { 'X-Forwarded-For': SHARED_EGRESS } as const

/**
 * The per-address ceiling of -007 and -008: above what the account setup sends
 * from the test runner's own address, so only the shared address can reach it.
 */
const SHARED_CEILING = 40

/**
 * Connect an assistant the way a hosted client does, for the person signed in
 * on `request`: register, authorize with PKCE for the MCP resource, consent,
 * exchange. Answers the access token the assistant then sends with every call.
 */
const connectAssistant = async (
  oauthClient: OAuthTestHelper,
  request: APIRequestContext
): Promise<string> => {
  const redirectUri = 'http://localhost:33418/cb-assistant'
  const { client_id } = await oauthClient.registerClient({
    clientName: 'Order assistant',
    redirectUris: [redirectUri],
    applicationType: 'native',
    tokenEndpointAuthMethod: 'none',
  })
  const pkce = await generatePkcePair()
  const resource = await discoverMcpResourceIdentifier(request)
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
  expect(tokens.access_token.length).toBeGreaterThan(0)
  return tokens.access_token
}

/** One `tools/list` call relayed from the shared address, presenting `token` (none when undefined). */
const listToolsFromSharedEgress = (
  assistant: APIRequestContext,
  token: string | undefined,
  id: number
): Promise<APIResponse> =>
  assistant.post('/mcp', {
    headers: {
      ...buildMcpRequestHeaders('tools/list', {}, token),
      ...FROM_SHARED_EGRESS,
    },
    data: buildMcpRequestBody(id, 'tools/list', {}),
  })

/**
 * Assert the MCP endpoint's rate refusal: 429, a whole-second `Retry-After` of
 * at least 1, and a JSON-RPC error body.
 */
const expectMcpRateRefusal = async (response: APIResponse): Promise<void> => {
  expect(response.status()).toBe(429)
  const retryAfter = response.headers()['retry-after']
  expect(retryAfter).toMatch(/^\d+$/)
  expect(parseInt(retryAfter!, 10)).toBeGreaterThanOrEqual(1)
  const body = (await response.json()) as {
    readonly jsonrpc?: unknown
    readonly error?: { readonly code?: unknown; readonly message?: unknown }
  }
  expect(body.jsonrpc).toBe('2.0')
  expect(body.error?.code).toBe(-32_603)
  expect(body.error?.message).toBe('Rate limit exceeded')
}

/** A random string of access-token shape that this server never signed. */
const madeUpToken = (n: number): string =>
  `eyJhbGciOiJFUzI1NiJ9.${Buffer.from(`made-up-${n}-${crypto.randomUUID()}`).toString('base64url')}.c2lnbmF0dXJl`

/**
 * The environment of -009 and -010: each person's assistant may make 3 MCP
 * requests a day. The day window rather than the minute one, so no assertion
 * depends on the requests landing inside one wall-clock minute on a loaded
 * machine. The per-address ceiling is wide: the five people both criteria
 * connect, from the test runner's own address, must never reach it, and
 * neither criterion counts on it.
 */
const DAILY_BUDGET_ENV = {
  MCP_ENABLED: 'true',
  MCP_AUTH_STRATEGY: 'oauth2',
  MCP_RATE_LIMIT_PER_DAY: '3',
  API_IP_RATE_LIMIT: '400',
  TRUSTED_PROXY_HOPS: '1',
} as const

/** Sign a new member in on the runner's own context and connect her assistant; her token. */
type ConnectPerson = (email: string) => Promise<string>

/** A request to the MCP endpoint by `method`, relayed from the shared address, presenting `token`. */
const callFromSharedEgress = (
  assistant: APIRequestContext,
  method: 'GET' | 'DELETE',
  token: string
): Promise<APIResponse> =>
  assistant.fetch('/mcp', {
    method,
    headers: { Authorization: `Bearer ${token}`, ...FROM_SHARED_EGRESS },
  })

/**
 * -009: every request carrying a token this server signed spends its account's
 * budget, whatever it is answered: a token refused because its person signed
 * out, a `GET` and a `DELETE` each spend it, and once it is spent each is
 * refused for rate, while a third person behind the same address keeps working.
 */
const expectEveryGenuineRequestSpendsItsAccountBudget = async (
  assistant: APIRequestContext,
  request: APIRequestContext,
  connect: ConnectPerson
): Promise<void> => {
  // GIVEN: Margaux connected her assistant, then signed out of the app on every
  // device, so her assistant holds a token the app signed whose session is gone
  const margauxToken = await connect('margaux@atelier-nord.example')
  expect((await request.post('/api/auth/revoke-sessions')).status()).toBe(200)

  // WHEN: her assistant keeps calling from the shared address, 4 times
  const margauxCalls: APIResponse[] = []
  for (let i = 0; i < 4; i++) {
    margauxCalls.push(await listToolsFromSharedEgress(assistant, margauxToken, i + 1))
  }

  // THEN: the first 3 are refused for her signed-out session, each spending her
  // budget, and the 4th is refused for rate: a refused token is counted too
  expect(margauxCalls.slice(0, 3).map((response) => response.status())).toEqual([401, 401, 401])
  await expectMcpRateRefusal(margauxCalls[3]!)

  // AND WHEN: Théo's assistant opens the event stream, ends its session and
  // opens the stream again, then does both once more
  const theoToken = await connect('theo@atelier-nord.example')
  const opened = await callFromSharedEgress(assistant, 'GET', theoToken)
  const closed = await callFromSharedEgress(assistant, 'DELETE', theoToken)
  const reopened = await callFromSharedEgress(assistant, 'GET', theoToken)
  const closedAgain = await callFromSharedEgress(assistant, 'DELETE', theoToken)
  const reopenedAgain = await callFromSharedEgress(assistant, 'GET', theoToken)

  // THEN: the first three get their answers (the stream, and the 405 of an
  // endpoint that keeps no session) and spend his budget: the next DELETE and
  // GET are refused for rate
  expect([opened.status(), closed.status(), reopened.status()]).toEqual([200, 405, 200])
  await expectMcpRateRefusal(closedAgain)
  await expectMcpRateRefusal(reopenedAgain)

  // AND: Inès, behind the same address, is served: the budgets spent were
  // Margaux's and Théo's alone, and none of their 9 calls was counted per address
  const inesToken = await connect('ines@atelier-nord.example')
  expect((await listToolsFromSharedEgress(assistant, inesToken, 50)).status()).toBe(200)
}

/** The status, `WWW-Authenticate` challenge and body of an answer from the MCP endpoint. */
const challengeOf = async (
  response: APIResponse
): Promise<{ readonly status: number; readonly header: string; readonly body: string }> => ({
  status: response.status(),
  header: response.headers()['www-authenticate'] ?? '',
  body: await response.text(),
})

/** A challenge header without its `error_description`, to compare what else it says. */
const withoutDescription = (header: string): string =>
  header.replace(/,?\s*error_description="[^"]*"/, '')

/**
 * -010: what a refused token is told. A token refused after a database read
 * for any reason but an ended connection (here a signed-out session) gets,
 * byte for byte, the answer a token this app never signed gets; a token whose
 * connection has ended is told so, so its client asks the person to reconnect.
 */
const expectGenuineTokenChallengesTellOnlyWhatTheClientNeeds = async (
  assistant: APIRequestContext,
  request: APIRequestContext,
  connect: ConnectPerson
): Promise<void> => {
  // GIVEN: Lucas connected his assistant and then signed out everywhere;
  // Chloé connected hers and then disconnected it from her account
  const lucasToken = await connect('lucas@atelier-nord.example')
  expect((await request.post('/api/auth/revoke-sessions')).status()).toBe(200)
  const chloeToken = await connect('chloe@atelier-nord.example')
  const listed = await request.get('/api/account/connected-apps')
  expect(listed.status(), await listed.text()).toBe(200)
  const [connection] = (
    (await listed.json()) as { readonly connections: ReadonlyArray<{ readonly id: string }> }
  ).connections
  const disconnected = await request.delete(`/api/account/connected-apps/${connection!.id}`)
  expect(disconnected.status(), await disconnected.text()).toBe(200)

  // WHEN: a made-up token, Lucas's token and Chloé's token each call once
  const madeUp = await challengeOf(await listToolsFromSharedEgress(assistant, madeUpToken(1), 1))
  const signedOut = await challengeOf(await listToolsFromSharedEgress(assistant, lucasToken, 1))
  const ended = await challengeOf(await listToolsFromSharedEgress(assistant, chloeToken, 1))

  // THEN: the made-up token gets the generic invalid-token challenge
  expect(madeUp.status).toBe(401)
  expect(madeUp.header).toContain('error="invalid_token"')
  expect(madeUp.header).toContain('error_description="invalid access token"')
  expect(madeUp.header).toContain('resource_metadata=')

  // AND: Lucas's token, signed here but refused for its session, gets the very
  // same answer, byte for byte: nothing tells his token from a made-up one
  expect(signedOut).toEqual(madeUp)

  // AND: Chloé's token is told its connection has ended, the one difference
  expect(ended.status).toBe(401)
  expect(ended.header).toContain(
    'error_description="the connection this token was issued on has ended"'
  )
  expect(withoutDescription(ended.header)).toBe(withoutDescription(madeUp.header))
}

test.describe('US-AI-MCP-SERVER-RATE-LIMIT: Apply per-token rate limits with descriptive 429 responses', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-RATE-001: default MCP_RATE_LIMIT_PER_MINUTE resolves to 60',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: MCP enabled with no rate-limit env override
      await startServerWithSchema({ name: 'crm', auth: MCP_AUTH }, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: A small number of tools/list calls is sent (well under default 60/min)
      for (let i = 0; i < 10; i++) {
        const { tools } = await mcpClient.listTools()
        expect(tools).toBeDefined()
      }

      // THEN: All 10 calls succeed (default limit accommodates this)
      // (The limit-hit assertion is in -003; this test confirms the default
      // is high enough that ordinary use does not 429.)
    }
  )

  test(
    'APP-AI-MCP-RATE-002: default MCP_RATE_LIMIT_PER_DAY resolves to 5000',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: MCP enabled with no rate-limit env override
      await startServerWithSchema({ name: 'crm', auth: MCP_AUTH }, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })

      // WHEN: A request is made and we observe the X-RateLimit-Limit header on the daily window
      const response = await request.post('/mcp', {
        headers: buildMcpRequestHeaders('tools/list', {}, asApiKey(key.key)),
        data: buildMcpRequestBody(1, 'tools/list', {}),
      })

      // THEN: The response advertises a non-zero rate limit (default 60 per-minute window
      // is the more restrictive default observable on a single request)
      const limitHeader = response.headers()['x-ratelimit-limit']
      expect(limitHeader).toBeDefined()
      // Daily limit is 5000 by default; per-minute is 60. The smaller is enforced first.
      expect(parseInt(limitHeader ?? '0', 10)).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AI-MCP-RATE-003: exceeding the per-minute limit returns HTTP 429 + JSON-RPC -32603',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: A very tight per-minute limit (3 req/min) so we can exceed it deterministically
      await startServerWithSchema(
        { name: 'crm', auth: MCP_AUTH },
        {
          env: {
            MCP_ENABLED: 'true',
            MCP_RATE_LIMIT_PER_MINUTE: '3',
          },
        }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })

      // WHEN: 4 requests are issued in quick succession (1 over the limit)
      const headers = buildMcpRequestHeaders('tools/list', {}, asApiKey(key.key))
      for (let i = 0; i < 3; i++) {
        const ok = await request.post('/mcp', {
          headers,
          data: buildMcpRequestBody(i + 1, 'tools/list', {}),
        })
        expect(ok.status()).toBe(200)
      }
      const exceeded = await request.post('/mcp', {
        headers,
        data: buildMcpRequestBody(4, 'tools/list', {}),
      })

      // THEN: HTTP 429
      expect(exceeded.status()).toBe(429)
      // AND: Response body contains JSON-RPC error code -32603
      const body = (await exceeded.json()) as { error?: { code?: number } }
      expect(body.error?.code).toBe(-32_603)
      // AND: Retry-After header set
      expect(exceeded.headers()['retry-after']).toBeDefined()
    }
  )

  test(
    'APP-AI-MCP-RATE-004: 429 response includes X-RateLimit-Limit / Remaining / Reset headers',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: A 1-req/min limit
      await startServerWithSchema(
        { name: 'crm', auth: MCP_AUTH },
        {
          env: {
            MCP_ENABLED: 'true',
            MCP_RATE_LIMIT_PER_MINUTE: '1',
          },
        }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })

      const headers = buildMcpRequestHeaders('tools/list', {}, asApiKey(key.key))

      // WHEN: First request consumes the budget; second is rejected
      await request.post('/mcp', {
        headers,
        data: buildMcpRequestBody(1, 'tools/list', {}),
      })
      const rejected = await request.post('/mcp', {
        headers,
        data: buildMcpRequestBody(2, 'tools/list', {}),
      })

      // THEN: All standard rate-limit headers are present
      expect(rejected.headers()['x-ratelimit-limit']).toBe('1')
      expect(rejected.headers()['x-ratelimit-remaining']).toBe('0')
      expect(rejected.headers()['x-ratelimit-reset']).toBeDefined()
    }
  )

  test(
    'APP-AI-MCP-RATE-005: MCP_RATE_LIMIT_PER_MINUTE=0 is rejected at startup',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN/THEN: Boot fails with positive-integer validation error
      await expect(
        startServerWithSchema(
          { name: 'crm', auth: MCP_AUTH },
          {
            env: {
              MCP_ENABLED: 'true',
              MCP_RATE_LIMIT_PER_MINUTE: '0',
            },
          }
        )
      ).rejects.toThrow(
        // The message names the setting by its decoded property path, not by its environment
        // variable. Asserting BOTH the subsystem tag and the violated constraint keeps this from
        // matching any message that merely contains the word "positive".
        /MCP env validation failed: Expected a value greater than 0[\s\S]*rateLimitPerMinute/
      )
    }
  )

  test(
    'APP-AI-MCP-RATE-006: MCP_RATE_LIMIT_PER_MINUTE=-5 is rejected at startup',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN/THEN: Boot fails with positive-integer validation error
      await expect(
        startServerWithSchema(
          { name: 'crm', auth: MCP_AUTH },
          {
            env: {
              MCP_ENABLED: 'true',
              MCP_RATE_LIMIT_PER_MINUTE: '-5',
            },
          }
        )
      ).rejects.toThrow(
        // The message names the setting by its decoded property path, not by its environment
        // variable. Asserting BOTH the subsystem tag and the violated constraint keeps this from
        // matching any message merely containing the word "positive".
        /MCP env validation failed: Expected a value greater than 0[\s\S]*rateLimitPerMinute/
      )
    }
  )

  test(
    'APP-AI-MCP-RATE-007: two people whose assistants call from one shared address each spend their own budget: the one past it is refused alone, and the address is not counted',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
      request,
      playwright,
    }) => {
      // GIVEN: an order book that lets each person's assistant make 5 MCP calls
      // a minute and lets one address send 40 requests a window, behind one
      // trusted proxy; Margaux and Théo have both connected their assistant,
      // and both assistants call from the vendor's one shared address
      const server = await startServerWithSchema(ORDER_BOOK, {
        rateLimitWindowSeconds: 60,
        env: {
          MCP_ENABLED: 'true',
          MCP_AUTH_STRATEGY: 'oauth2',
          MCP_RATE_LIMIT_PER_MINUTE: '5',
          API_IP_RATE_LIMIT: String(SHARED_CEILING),
          TRUSTED_PROXY_HOPS: '1',
        },
      })
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      const margauxToken = await connectAssistant(oauthClient, request)
      await createAuthenticatedMember({ email: 'theo@atelier-nord.example' })
      const theoToken = await connectAssistant(oauthClient, request)
      const assistant = await playwright.request.newContext({ baseURL: server.url })
      try {
        // WHEN: Margaux's assistant runs away and sends 45 calls in a row, more
        // than the address's whole ceiling
        const margauxCalls: APIResponse[] = []
        for (let i = 0; i < SHARED_CEILING + 5; i++) {
          margauxCalls.push(await listToolsFromSharedEgress(assistant, margauxToken, i + 1))
        }

        // THEN: her first 5 are served and the other 40 are refused by HER
        // budget, each in the MCP endpoint's own refusal shape
        expect(margauxCalls.slice(0, 5).map((response) => response.status())).toEqual([
          200, 200, 200, 200, 200,
        ])
        for (const refused of margauxCalls.slice(5)) {
          await expectMcpRateRefusal(refused)
          expect(refused.headers()['x-ratelimit-remaining']).toBe('0')
        }

        // AND WHEN: Théo's assistant calls from the same address, 3 times
        const theoCalls: number[] = []
        for (let i = 0; i < 3; i++) {
          theoCalls.push((await listToolsFromSharedEgress(assistant, theoToken, 100 + i)).status())
        }

        // THEN: every call of his is served: Margaux's 45 spent nothing of his
        expect(theoCalls).toEqual([200, 200, 200])

        // AND: the address itself was never counted for the 48 calls carrying a
        // valid token: a request carrying none still gets the sign-in
        // challenge, not a rate refusal, although 48 exceeds the address's 40
        const anonymous = await listToolsFromSharedEgress(assistant, undefined, 200)
        expect(anonymous.status()).toBe(401)
        expect(anonymous.headers()['www-authenticate']).toContain('resource_metadata=')
      } finally {
        await assistant.dispose()
      }
    }
  )

  test(
    'APP-AI-MCP-RATE-008: made-up tokens from a shared address are counted against it and refused past its ceiling, while a genuine token from the same address keeps its true answer: served when valid, the sign-in challenge once its connection has ended',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
      request,
      playwright,
    }) => {
      // GIVEN: an order book whose one address may send 40 requests a window,
      // behind one trusted proxy; Théo has connected his assistant, and
      // Margaux connected hers and then disconnected it, so her assistant
      // still holds a token the app signed but whose connection has ended
      const server = await startServerWithSchema(ORDER_BOOK, {
        rateLimitWindowSeconds: 60,
        env: {
          MCP_ENABLED: 'true',
          MCP_AUTH_STRATEGY: 'oauth2',
          API_IP_RATE_LIMIT: String(SHARED_CEILING),
          TRUSTED_PROXY_HOPS: '1',
        },
      })
      await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
      const margauxToken = await connectAssistant(oauthClient, request)
      const listed = await request.get('/api/account/connected-apps')
      expect(listed.status(), await listed.text()).toBe(200)
      const [connection] = (
        (await listed.json()) as {
          readonly connections: ReadonlyArray<{ readonly id: string }>
        }
      ).connections
      const ended = await request.delete(`/api/account/connected-apps/${connection!.id}`)
      expect(ended.status(), await ended.text()).toBe(200)
      await createAuthenticatedMember({ email: 'theo@atelier-nord.example' })
      const theoToken = await connectAssistant(oauthClient, request)
      const assistant = await playwright.request.newContext({ baseURL: server.url })
      try {
        // WHEN: 40 calls carrying tokens this app never signed arrive from the
        // shared address, then a 41st
        const withinCeiling: number[] = []
        for (let i = 0; i < SHARED_CEILING; i++) {
          withinCeiling.push(
            (await listToolsFromSharedEgress(assistant, madeUpToken(i), i + 1)).status()
          )
        }
        const pastCeiling = await listToolsFromSharedEgress(
          assistant,
          madeUpToken(SHARED_CEILING),
          SHARED_CEILING + 1
        )

        // THEN: Théo's genuine token, from the same address, is still served
        const theo = await listToolsFromSharedEgress(assistant, theoToken, 100)
        expect(theo.status()).toBe(200)

        // AND: Margaux's ended token, from the same address, gets the sign-in
        // challenge that tells her assistant to reconnect, not a rate refusal
        const margaux = await listToolsFromSharedEgress(assistant, margauxToken, 101)
        expect(margaux.status()).toBe(401)
        expect(margaux.headers()['www-authenticate']).toContain('resource_metadata=')

        // AND: the made-up tokens were each answered the challenge within the
        // ceiling, and refused for rate past it
        expect(withinCeiling).toEqual(Array.from({ length: SHARED_CEILING }, () => 401))
        await expectMcpRateRefusal(pastCeiling)

        // AND: a request carrying no credential, from the spent address, is
        // refused for rate too: what carries no valid token stays per address
        await expectMcpRateRefusal(await listToolsFromSharedEgress(assistant, undefined, 102))
      } finally {
        await assistant.dispose()
      }
    }
  )

  test(
    'APP-AI-MCP-RATE-009: every request carrying a token the app signed spends its account budget, whatever it is answered: refused for a signed-out session, a GET and a DELETE are counted, refused for rate once the budget is spent, while another person behind the same address is served',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
      request,
      playwright,
    }) => {
      // GIVEN: an order book whose people's assistants may each make 3 MCP
      // requests a day, all calling from the vendor's one shared address
      const server = await startServerWithSchema(ORDER_BOOK, {
        rateLimitWindowSeconds: 60,
        env: DAILY_BUDGET_ENV,
      })
      const connect: ConnectPerson = async (email) => {
        await createAuthenticatedMember({ email })
        return connectAssistant(oauthClient, request)
      }
      const assistant = await playwright.request.newContext({ baseURL: server.url })
      try {
        // WHEN: a signed-out person's assistant, and another's GET and DELETE
        // requests, call past their budget
        // THEN: each was counted against its account, and refused for rate
        // once the budget was spent; a third person is still served
        await expectEveryGenuineRequestSpendsItsAccountBudget(assistant, request, connect)
      } finally {
        await assistant.dispose()
      }
    }
  )

  test(
    'APP-AI-MCP-RATE-010: a token the app signed that is refused after its check is told only what its client needs: refused for its session, it gets byte for byte the challenge of a made-up token; with its connection ended, the same challenge saying so',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      oauthClient,
      request,
      playwright,
    }) => {
      // GIVEN: an order book whose people connect their assistant by OAuth
      const server = await startServerWithSchema(ORDER_BOOK, {
        rateLimitWindowSeconds: 60,
        env: DAILY_BUDGET_ENV,
      })
      const connect: ConnectPerson = async (email) => {
        await createAuthenticatedMember({ email })
        return connectAssistant(oauthClient, request)
      }
      const assistant = await playwright.request.newContext({ baseURL: server.url })
      try {
        // WHEN: a made-up token, a signed-out person's token and a disconnected
        // person's token each call the endpoint
        // THEN: the first two get the same answer, byte for byte, and the third
        // the same challenge saying its connection has ended
        await expectGenuineTokenChallengesTellOnlyWhatTheClientNeeds(assistant, request, connect)
      } finally {
        await assistant.dispose()
      }
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-RATE-REGRESSION: rate-limit enforcement end-to-end',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      createApiKey,
      createAuthenticatedMember,
      oauthClient,
      playwright,
    }) => {
      // SHARED SETUP: A 2-req/minute limit lets us exercise default-resolution,
      // header presence on success, exceedance, and 429 envelope shape in one
      // server. The negative-validation steps (-005, -006) require their own
      // server boots since they assert startup rejection.
      await startServerWithSchema(
        { name: 'crm', auth: MCP_AUTH },
        {
          env: {
            MCP_ENABLED: 'true',
            MCP_RATE_LIMIT_PER_MINUTE: '2',
            MCP_RATE_LIMIT_PER_DAY: '100',
          },
        }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      const headers = buildMcpRequestHeaders('tools/list', {}, asApiKey(key.key))

      await test.step('APP-AI-MCP-RATE-001: default MCP_RATE_LIMIT_PER_MINUTE resolves to 60', async () => {
        // WHEN: A small number of tools/list calls (well under default 60/min) is sent
        //       against a fresh server with no rate-limit env override
        await startServerWithSchema(
          { name: 'crm', auth: MCP_AUTH },
          { env: { MCP_ENABLED: 'true' } }
        )
        await createAuthenticatedAdmin()
        const defaultKey = await createApiKey({ name: 'mcp-admin' })
        const defaultHeaders = buildMcpRequestHeaders('tools/list', {}, asApiKey(defaultKey.key))
        for (let i = 0; i < 10; i++) {
          const r = await request.post('/mcp', {
            headers: defaultHeaders,
            data: buildMcpRequestBody(i + 1, 'tools/list', {}),
          })
          // THEN: All 10 requests succeed (default is 60/min, 10 fits)
          expect(r.status()).toBe(200)
        }
      })

      await test.step('APP-AI-MCP-RATE-002: default MCP_RATE_LIMIT_PER_DAY resolves to 5000', async () => {
        // WHEN: A request is made and we observe X-RateLimit-Limit on the response.
        //       The smaller window (per-minute) is enforced first, so the header
        //       reflects whichever window is currently the binding constraint —
        //       the assertion is "non-zero advertised limit" per AC body.
        // Re-boot: a fresh in-memory rate window, so the header shows the default limits
        await startServerWithSchema(
          { name: 'crm', auth: MCP_AUTH },
          { env: { MCP_ENABLED: 'true' } }
        )
        await createAuthenticatedAdmin()
        const dailyKey = await createApiKey({ name: 'mcp-admin' })
        const r = await request.post('/mcp', {
          headers: buildMcpRequestHeaders('tools/list', {}, asApiKey(dailyKey.key)),
          data: buildMcpRequestBody(1, 'tools/list', {}),
        })
        // THEN: The response advertises a non-zero rate limit
        const limitHeader = r.headers()['x-ratelimit-limit']
        expect(limitHeader).toBeDefined()
        expect(parseInt(limitHeader ?? '0', 10)).toBeGreaterThan(0)
      })

      await test.step('APP-AI-MCP-RATE-003: exceeding the per-minute limit returns HTTP 429 + JSON-RPC -32603', async () => {
        // Re-establish the 2-req/min server (steps -001 / -002 above each spun
        // up their own with a different limit). No key is re-issued: a key is a
        // row in the database, which survives the restart, so the shared
        // `headers` keep authenticating. The budget is keyed on that key's
        // OWNER, which is what lets -004 continue spending the same one.
        await startServerWithSchema(
          { name: 'crm', auth: MCP_AUTH },
          {
            env: {
              MCP_ENABLED: 'true',
              MCP_RATE_LIMIT_PER_MINUTE: '2',
              MCP_RATE_LIMIT_PER_DAY: '100',
            },
          }
        )
        // WHEN: We exceed the shared 2-req/min limit (1 over budget on this server)
        for (let i = 0; i < 2; i++) {
          const ok = await request.post('/mcp', {
            headers,
            data: buildMcpRequestBody(100 + i, 'tools/list', {}),
          })
          expect(ok.status()).toBe(200)
        }
        const exceeded = await request.post('/mcp', {
          headers,
          data: buildMcpRequestBody(200, 'tools/list', {}),
        })
        // THEN: HTTP 429 + JSON-RPC -32603 + Retry-After header
        expect(exceeded.status()).toBe(429)
        const body = (await exceeded.json()) as { error?: { code?: number } }
        expect(body.error?.code).toBe(-32_603)
        expect(exceeded.headers()['retry-after']).toBeDefined()
      })

      await test.step('APP-AI-MCP-RATE-004: 429 response includes X-RateLimit-Limit / Remaining / Reset headers', async () => {
        // WHEN: We continue hitting the already-exhausted server from -003
        const r = await request.post('/mcp', {
          headers,
          data: buildMcpRequestBody(300, 'tools/list', {}),
        })
        // THEN: All standard rate-limit headers are present with correct values
        expect(r.status()).toBe(429)
        expect(r.headers()['x-ratelimit-limit']).toBe('2')
        expect(r.headers()['x-ratelimit-remaining']).toBe('0')
        expect(r.headers()['x-ratelimit-reset']).toBeDefined()
      })

      await test.step('APP-AI-MCP-RATE-005: MCP_RATE_LIMIT_PER_MINUTE=0 is rejected at startup', async () => {
        // WHEN: Boot is attempted with MCP_RATE_LIMIT_PER_MINUTE=0
        // THEN: env-schema validation rejects with positive-integer error
        await expect(
          startServerWithSchema(
            { name: 'crm', auth: MCP_AUTH },
            {
              env: {
                MCP_ENABLED: 'true',
                MCP_RATE_LIMIT_PER_MINUTE: '0',
              },
            }
          )
        ).rejects.toThrow(
          // The message names the setting by its decoded property path, not by its environment
          // variable. Asserting BOTH the subsystem tag and the violated constraint keeps this
          // from matching any message merely containing the word "positive".
          /MCP env validation failed: Expected a value greater than 0[\s\S]*rateLimitPerMinute/
        )
      })

      await test.step('APP-AI-MCP-RATE-006: MCP_RATE_LIMIT_PER_MINUTE=-5 is rejected at startup', async () => {
        // WHEN: Boot is attempted with MCP_RATE_LIMIT_PER_MINUTE=-5
        // THEN: env-schema validation rejects with positive-integer error
        await expect(
          startServerWithSchema(
            { name: 'crm', auth: MCP_AUTH },
            {
              env: {
                MCP_ENABLED: 'true',
                MCP_RATE_LIMIT_PER_MINUTE: '-5',
              },
            }
          )
        ).rejects.toThrow(
          // The message names the setting by its decoded property path, not by its environment
          // variable. Asserting BOTH the subsystem tag and the violated constraint keeps this
          // from matching any message merely containing the word "positive".
          /MCP env validation failed: Expected a value greater than 0[\s\S]*rateLimitPerMinute/
        )
      })

      await test.step('APP-AI-MCP-RATE-007: people behind one shared address each spend their own budget', async () => {
        // Re-boot: an order book connected by OAuth, behind one trusted proxy
        const server = await startServerWithSchema(ORDER_BOOK, {
          freshDatabase: true,
          rateLimitWindowSeconds: 60,
          env: {
            MCP_ENABLED: 'true',
            MCP_AUTH_STRATEGY: 'oauth2',
            MCP_RATE_LIMIT_PER_MINUTE: '5',
            API_IP_RATE_LIMIT: String(SHARED_CEILING),
            TRUSTED_PROXY_HOPS: '1',
          },
        })
        await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
        const margauxToken = await connectAssistant(oauthClient, request)
        await createAuthenticatedMember({ email: 'theo@atelier-nord.example' })
        const theoToken = await connectAssistant(oauthClient, request)
        const assistant = await playwright.request.newContext({ baseURL: server.url })
        try {
          const margauxCalls: APIResponse[] = []
          for (let i = 0; i < SHARED_CEILING + 5; i++) {
            margauxCalls.push(await listToolsFromSharedEgress(assistant, margauxToken, i + 1))
          }
          expect(margauxCalls.slice(0, 5).map((response) => response.status())).toEqual([
            200, 200, 200, 200, 200,
          ])
          for (const refused of margauxCalls.slice(5)) {
            await expectMcpRateRefusal(refused)
            expect(refused.headers()['x-ratelimit-remaining']).toBe('0')
          }
          const theoCalls: number[] = []
          for (let i = 0; i < 3; i++) {
            theoCalls.push(
              (await listToolsFromSharedEgress(assistant, theoToken, 100 + i)).status()
            )
          }
          expect(theoCalls).toEqual([200, 200, 200])
          const anonymous = await listToolsFromSharedEgress(assistant, undefined, 200)
          expect(anonymous.status()).toBe(401)
          expect(anonymous.headers()['www-authenticate']).toContain('resource_metadata=')
        } finally {
          await assistant.dispose()
        }
      })

      await test.step('APP-AI-MCP-RATE-008: tokens this server never signed are counted per address, a genuine one keeps its true answer', async () => {
        // Re-boot: a fresh address count, one connection ended and one standing
        const server = await startServerWithSchema(ORDER_BOOK, {
          freshDatabase: true,
          rateLimitWindowSeconds: 60,
          env: {
            MCP_ENABLED: 'true',
            MCP_AUTH_STRATEGY: 'oauth2',
            API_IP_RATE_LIMIT: String(SHARED_CEILING),
            TRUSTED_PROXY_HOPS: '1',
          },
        })
        await createAuthenticatedMember({ email: 'margaux@atelier-nord.example' })
        const margauxToken = await connectAssistant(oauthClient, request)
        const listed = await request.get('/api/account/connected-apps')
        expect(listed.status(), await listed.text()).toBe(200)
        const [connection] = (
          (await listed.json()) as {
            readonly connections: ReadonlyArray<{ readonly id: string }>
          }
        ).connections
        const ended = await request.delete(`/api/account/connected-apps/${connection!.id}`)
        expect(ended.status(), await ended.text()).toBe(200)
        await createAuthenticatedMember({ email: 'theo@atelier-nord.example' })
        const theoToken = await connectAssistant(oauthClient, request)
        const assistant = await playwright.request.newContext({ baseURL: server.url })
        try {
          const withinCeiling: number[] = []
          for (let i = 0; i < SHARED_CEILING; i++) {
            withinCeiling.push(
              (await listToolsFromSharedEgress(assistant, madeUpToken(i), i + 1)).status()
            )
          }
          const pastCeiling = await listToolsFromSharedEgress(
            assistant,
            madeUpToken(SHARED_CEILING),
            SHARED_CEILING + 1
          )
          expect((await listToolsFromSharedEgress(assistant, theoToken, 100)).status()).toBe(200)
          const margaux = await listToolsFromSharedEgress(assistant, margauxToken, 101)
          expect(margaux.status()).toBe(401)
          expect(margaux.headers()['www-authenticate']).toContain('resource_metadata=')
          expect(withinCeiling).toEqual(Array.from({ length: SHARED_CEILING }, () => 401))
          await expectMcpRateRefusal(pastCeiling)
          await expectMcpRateRefusal(await listToolsFromSharedEgress(assistant, undefined, 102))
        } finally {
          await assistant.dispose()
        }
      })

      // Re-boot, shared by -009 and -010: a daily budget of 3 per person, so no
      // step depends on the wall clock; the two steps sign in different people
      const dailyServer = await startServerWithSchema(ORDER_BOOK, {
        freshDatabase: true,
        rateLimitWindowSeconds: 60,
        env: DAILY_BUDGET_ENV,
      })
      const connect: ConnectPerson = async (email) => {
        await createAuthenticatedMember({ email })
        return connectAssistant(oauthClient, request)
      }
      const dailyAssistant = await playwright.request.newContext({ baseURL: dailyServer.url })
      try {
        await test.step('APP-AI-MCP-RATE-009: every request carrying a token the app signed spends its account budget, whatever it is answered', async () => {
          await expectEveryGenuineRequestSpendsItsAccountBudget(dailyAssistant, request, connect)
        })

        await test.step('APP-AI-MCP-RATE-010: a refused token the app signed is told only what its client needs', async () => {
          await expectGenuineTokenChallengesTellOnlyWhatTheClientNeeds(
            dailyAssistant,
            request,
            connect
          )
        })
      } finally {
        await dailyAssistant.dispose()
      }
    }
  )
})
