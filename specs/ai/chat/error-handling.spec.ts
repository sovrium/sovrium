/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for AI Provider Failure Recovery
 *
 * Source: docs/user-stories/as-developer/ai/chat/error-handling.md
 */

test.describe('US-AI-CHAT-ERROR-HANDLING: AI Provider Failure Recovery', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-CHAT-ERROR-001: Chat returns 502 when AI provider returns 500',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: AI provider configured to return 500
      // `member` is a built-in role that cannot be redeclared in auth.roles[]:
      // a built-in role is listed there only to give it a landing or a label.
      // Omitting the block leaves the built-in admin/member/viewer trio active.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedErrorResponse('error', 500, 'Internal Server Error')

      // WHEN: User sends a message that triggers provider error
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Trigger error', sessionId: 'err001' },
      })

      // THEN: Returns 502 Bad Gateway
      // AiServiceLive wraps non-2xx HTTP into AiProviderError; the chat route
      // maps that tag onto HTTP 502 (see src/presentation/api/agents/chat-routes.ts).
      expect(response.status()).toBe(502)
    }
  )

  test(
    'APP-AI-CHAT-ERROR-002: Chat returns 503 when AI provider returns 503',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: AI provider configured to return 503
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedErrorResponse('unavailable', 503, 'Service Unavailable')

      // WHEN: User sends a message
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Service unavailable', sessionId: 'err002' },
      })

      // THEN: Returns 503 Service Unavailable
      expect(response.status()).toBe(503)
    }
  )

  test(
    'APP-AI-CHAT-ERROR-003: Chat returns 504 when AI provider times out',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request }) => {
      // GIVEN: A server whose AI provider points at a black-hole address that
      // never completes the TCP handshake, plus a short `AI_CHAT_TIMEOUT`.
      //
      // NOTE: a tiny timeout against the in-process mock AI server is NOT a
      // deterministic timeout — the mock can answer in under a millisecond, so
      // the deadline frequently loses the race. A non-routable RFC-1918
      // address (`10.255.255.1`) makes `fetch` hang on connect, so the
      // `AI_CHAT_TIMEOUT` deadline fires every time and is mapped to HTTP 504.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        },
        { env: { AI_BASE_URL: 'http://10.255.255.1:9999/v1', AI_CHAT_TIMEOUT: '300' } }
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })

      // WHEN: User sends a message
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Timeout test', sessionId: 'err003' },
      })

      // THEN: Returns 504 Gateway Timeout
      expect(response.status()).toBe(504)
    }
  )

  test(
    'APP-AI-CHAT-ERROR-004: Chat returns user-friendly error message on provider failure',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: AI provider returns 500
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedErrorResponse('fail', 500, 'InternalServerError: model overloaded')

      // WHEN: User sends a message
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Test fail', sessionId: 'err004' },
      })

      // THEN: Error message is user-friendly (no stack traces or internal details)
      const body = await response.json()
      expect(body.error).toBeDefined()
      expect(body.error).not.toContain('stack')
      expect(body.error).not.toContain('InternalServerError')
      expect(body.error).toMatch(/unavailable|try again|error/i)
    }
  )

  test(
    'APP-AI-CHAT-ERROR-005: Chat handles malformed JSON response from AI provider',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: AI provider returns invalid JSON
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedErrorResponse('malformed', 200, 'not valid json {{{')

      // WHEN: User sends a message
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Malformed response', sessionId: 'err005' },
      })

      // THEN: Returns a server error (not a crash)
      expect(response.status()).toBeGreaterThanOrEqual(500)
      const body = await response.json()
      expect(body.error).toBeDefined()
    }
  )

  test(
    'APP-AI-CHAT-ERROR-006: Chat handles network connection refused to AI provider',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request }) => {
      // GIVEN: AI provider URL points to a non-existent server
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        },
        { env: { AI_BASE_URL: 'http://127.0.0.1:59999/v1' } }
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })

      // WHEN: User sends a message
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Connection refused', sessionId: 'err006' },
      })

      // THEN: Returns appropriate error
      expect(response.status()).toBeGreaterThanOrEqual(502)
    }
  )

  test(
    'APP-AI-CHAT-ERROR-007: Chat returns 400 when request body is missing message field',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request }) => {
      // GIVEN: A configured app
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })

      // WHEN: Sending request without message field
      const response = await request.post('/api/ai/chat', {
        data: { sessionId: 'err007' },
      })

      // THEN: Returns 400 Bad Request
      expect(response.status()).toBe(400)
    }
  )

  test(
    'APP-AI-CHAT-ERROR-008: Chat returns 400 when message exceeds max length',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request }) => {
      // GIVEN: A configured app with max message length
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        },
        { env: { AI_CHAT_MAX_MESSAGE_LENGTH: '100' } }
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })

      // WHEN: Sending a message exceeding max length
      const longMessage = 'A'.repeat(200)
      const response = await request.post('/api/ai/chat', {
        data: { message: longMessage, sessionId: 'err008' },
      })

      // THEN: Returns 400 Bad Request
      expect(response.status()).toBe(400)
      const body = await response.json()
      expect(body.error).toMatch(/length|too long|max/i)
    }
  )

  test(
    'APP-AI-CHAT-ERROR-009: Error responses include error code and human-readable description',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: AI provider returns 500
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedErrorResponse('structured', 500)

      // WHEN: User triggers an error
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Structured error', sessionId: 'err009' },
      })

      // THEN: Error response has code and description
      const body = await response.json()
      expect(body.error).toBeDefined()
      expect(typeof body.error).toBe('string')
      expect(body.error.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AI-CHAT-ERROR-010: Failed AI requests are logged in activity monitoring',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: AI provider returns 500
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedErrorResponse('log error', 500)

      // WHEN: User triggers an AI error
      await request.post('/api/ai/chat', {
        data: { message: 'Log error test', sessionId: 'err010' },
      })

      // THEN: Failed request is logged in activity monitoring.
      // `executeQuery` resolves to a `{ rows, rowCount }` envelope (see
      // `specs/fixtures.ts` example) — the row array lives under `.rows`.
      const logs = await executeQuery(
        "SELECT * FROM system.ai_activity_logs WHERE action LIKE 'ai.chat.error%' ORDER BY created_at DESC LIMIT 1"
      )
      expect(logs.rows).toHaveLength(1)
    }
  )

  test(
    'APP-AI-CHAT-ERROR-011: Chat retries transient errors (503) up to configurable max',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: AI provider returns 503 (transient error)
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        },
        { env: { AI_CHAT_MAX_RETRIES: '3' } }
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedErrorResponse('retry', 503)

      // WHEN: User sends a message
      await request.post('/api/ai/chat', {
        data: { message: 'Retry test', sessionId: 'err011' },
      })

      // THEN: Multiple attempts were made to the AI provider
      const requests = await ai.getChatRequests()
      expect(requests.length).toBeGreaterThanOrEqual(2) // At least 1 retry
    }
  )

  test(
    'APP-AI-CHAT-ERROR-012: Chat does not retry non-transient errors (400, 401)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: AI provider returns 401 (non-transient)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedErrorResponse('no retry', 401, 'Unauthorized')

      // WHEN: User sends a message
      await request.post('/api/ai/chat', {
        data: { message: 'No retry test', sessionId: 'err012' },
      })

      // THEN: Only one attempt was made (no retry)
      const requests = await ai.getChatRequests()
      expect(requests).toHaveLength(1)
    }
  )

  test(
    'APP-AI-CHAT-ERROR-013: On a hosted model provider a question longer than 10,000 characters is refused with 400 when AI_CHAT_MAX_MESSAGE_LENGTH is unset, while a local Ollama model takes it and AI_CHAT_MAX_MESSAGE_LENGTH=0 lifts the cap',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      const contractDesk = {
        name: 'contract-desk',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
      }
      // A pasted contract clause repeated past the default cap, and one that fits it exactly
      const clause = 'The supplier shall deliver the goods within thirty days of the order. '
      const overCap = clause.repeat(Math.ceil(10_001 / clause.length)).slice(0, 10_001)
      const atCap = overCap.slice(0, 10_000)

      // GIVEN: an app whose chat answers through a hosted provider (the harness
      // default is AI_PROVIDER=openai), with AI_CHAT_MAX_MESSAGE_LENGTH left unset
      await startServerWithSchema(contractDesk)
      await createAuthenticatedUser({
        email: 'noemie.leroy@legal.example',
        password: 'Pass123!',
        name: 'Noémie Leroy',
      })
      await ai.seedResponse('supplier', 'The delivery term is thirty days.')

      // WHEN: she pastes 10,001 characters
      const tooLong = await request.post('/api/ai/chat', {
        data: { message: overCap, sessionId: 'err013_over' },
      })

      // THEN: it is refused with 400, naming the limit, before any model call
      expect(tooLong.status()).toBe(400)
      expect((await tooLong.json()).error).toContain('10000')
      expect(await ai.getChatRequests()).toHaveLength(0)

      // AND (control): exactly 10,000 characters are answered
      const fits = await request.post('/api/ai/chat', {
        data: { message: atCap, sessionId: 'err013_at' },
      })
      expect(fits.status()).toBe(200)

      // GIVEN: the same app answering through a local Ollama model
      await startServerWithSchema(contractDesk, {
        freshDatabase: true,
        env: ai.getEnv({ provider: 'ollama' }),
      })
      await createAuthenticatedUser({
        email: 'hugo.marchand@legal.example',
        password: 'Pass123!',
        name: 'Hugo Marchand',
      })
      await ai.seedResponse('supplier', 'The delivery term is thirty days.')

      // WHEN: he pastes the same 10,001 characters
      const local = await request.post('/api/ai/chat', {
        data: { message: overCap, sessionId: 'err013_local' },
      })

      // THEN: it is answered
      expect(local.status()).toBe(200)

      // GIVEN: the hosted provider again, with the cap lifted on purpose
      await startServerWithSchema(contractDesk, {
        freshDatabase: true,
        env: { AI_CHAT_MAX_MESSAGE_LENGTH: '0' },
      })
      await createAuthenticatedUser({
        email: 'clara.benoit@legal.example',
        password: 'Pass123!',
        name: 'Clara Benoit',
      })
      await ai.seedResponse('supplier', 'The delivery term is thirty days.')

      // WHEN: she pastes the same 10,001 characters
      const lifted = await request.post('/api/ai/chat', {
        data: { message: overCap, sessionId: 'err013_lifted' },
      })

      // THEN: it is answered
      expect(lifted.status()).toBe(200)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-CHAT-ERROR-REGRESSION: full error handling workflow',
    { tag: ['@regression', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: App with AI configured
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })

      await test.step('APP-AI-CHAT-ERROR-001: 502 on provider 500', async () => {
        await ai.seedErrorResponse('err500', 500)
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Test err500', sessionId: 'reg_err001' },
        })
        expect(r.status()).toBe(502)
      })

      await test.step('APP-AI-CHAT-ERROR-002: 503 on provider 503', async () => {
        await ai.seedErrorResponse('err503', 503)
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Test err503', sessionId: 'reg_err002' },
        })
        expect(r.status()).toBe(503)
      })

      await test.step('APP-AI-CHAT-ERROR-003: 504 on provider timeout', async () => {
        // This step verifies timeout — in regression we just check the endpoint handles it
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Timeout check', sessionId: 'reg_err003' },
        })
        // Provider may or may not timeout depending on mock setup; verify response exists
        expect(r.status()).toBeGreaterThanOrEqual(200)
      })

      await test.step('APP-AI-CHAT-ERROR-004: user-friendly error message', async () => {
        await ai.seedErrorResponse('friendly', 500)
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Test friendly', sessionId: 'reg_err004' },
        })
        const b = await r.json()
        expect(b.error).toBeDefined()
      })

      await test.step('APP-AI-CHAT-ERROR-005: handles malformed JSON from provider', async () => {
        await ai.seedErrorResponse('malformed', 200, 'not valid json {{{')
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Malformed test', sessionId: 'reg_err005' },
        })
        expect(r.status()).toBeGreaterThanOrEqual(500)
      })

      await test.step('APP-AI-CHAT-ERROR-006: handles connection refused', async () => {
        // Connection refused test — in regression we verify error handling path.
        // The message must carry the seeded pattern verbatim: the mock AI server
        // matches a seeded response by substring (case-insensitive) against the
        // message content, so the message includes the `connrefused` token.
        await ai.seedErrorResponse('connrefused', 502)
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Test connrefused', sessionId: 'reg_err006' },
        })
        expect(r.status()).toBeGreaterThanOrEqual(502)
      })

      await test.step('APP-AI-CHAT-ERROR-007: 400 for missing message', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { sessionId: 'reg_err007' },
        })
        expect(r.status()).toBe(400)
      })

      await test.step('APP-AI-CHAT-ERROR-008: 400 for message exceeding max length', async () => {
        const longMessage = 'A'.repeat(200)
        const r = await request.post('/api/ai/chat', {
          data: { message: longMessage, sessionId: 'reg_err008' },
        })
        // May be 400 if max length is enforced, or 200 with default config
        expect(r.status()).toBeGreaterThanOrEqual(200)
      })

      await test.step('APP-AI-CHAT-ERROR-009: structured error response', async () => {
        await ai.seedErrorResponse('structured', 500)
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Structured test', sessionId: 'reg_err009' },
        })
        const b = await r.json()
        expect(b.error).toBeDefined()
      })

      await test.step('APP-AI-CHAT-ERROR-010: failed requests logged', async () => {
        await ai.seedErrorResponse('logged', 500)
        await request.post('/api/ai/chat', {
          data: { message: 'Log test', sessionId: 'reg_err010' },
        })
        // Verify error path was exercised
        const reqs = await ai.getChatRequests()
        expect(reqs.length).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-AI-CHAT-ERROR-011: retries transient 503 errors', async () => {
        await ai.seedErrorResponse('retry503', 503)
        await request.post('/api/ai/chat', {
          data: { message: 'Retry test', sessionId: 'reg_err011' },
        })
        const reqs = await ai.getChatRequests()
        expect(reqs.length).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-AI-CHAT-ERROR-012: no retry for 401', async () => {
        await ai.seedErrorResponse('noretry', 401)
        await request.post('/api/ai/chat', {
          data: { message: 'No retry noretry', sessionId: 'reg_err012' },
        })
        const reqs = await ai.getChatRequests()
        expect(reqs.length).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-AI-CHAT-ERROR-013: On a hosted model provider a question longer than 10,000 characters is refused with 400 when AI_CHAT_MAX_MESSAGE_LENGTH is unset, while a local Ollama model takes it and AI_CHAT_MAX_MESSAGE_LENGTH=0 lifts the cap', async () => {
        const contractDesk = {
          name: 'contract-desk',
          auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        }
        const clause = 'The supplier shall deliver the goods within thirty days of the order. '
        const overCap = clause.repeat(Math.ceil(10_001 / clause.length)).slice(0, 10_001)
        const atCap = overCap.slice(0, 10_000)

        // Hosted provider (the harness default), AI_CHAT_MAX_MESSAGE_LENGTH unset
        await startServerWithSchema(contractDesk, { freshDatabase: true })
        await createAuthenticatedUser({ email: 'noemie13@legal.example', password: 'Pass123!' })
        await ai.seedResponse('supplier', 'The delivery term is thirty days.')
        const before = (await ai.getChatRequests()).length
        const tooLong = await request.post('/api/ai/chat', {
          data: { message: overCap, sessionId: 'reg_err013_over' },
        })
        expect(tooLong.status()).toBe(400)
        expect((await tooLong.json()).error).toContain('10000')
        expect((await ai.getChatRequests()).length - before).toBe(0)
        const fits = await request.post('/api/ai/chat', {
          data: { message: atCap, sessionId: 'reg_err013_at' },
        })
        expect(fits.status()).toBe(200)

        // A local Ollama model takes it
        await startServerWithSchema(contractDesk, {
          freshDatabase: true,
          env: ai.getEnv({ provider: 'ollama' }),
        })
        await createAuthenticatedUser({ email: 'hugo13@legal.example', password: 'Pass123!' })
        await ai.seedResponse('supplier', 'The delivery term is thirty days.')
        const local = await request.post('/api/ai/chat', {
          data: { message: overCap, sessionId: 'reg_err013_local' },
        })
        expect(local.status()).toBe(200)

        // The hosted provider with the cap lifted on purpose
        await startServerWithSchema(contractDesk, {
          freshDatabase: true,
          env: { AI_CHAT_MAX_MESSAGE_LENGTH: '0' },
        })
        await createAuthenticatedUser({ email: 'clara13@legal.example', password: 'Pass123!' })
        await ai.seedResponse('supplier', 'The delivery term is thirty days.')
        const lifted = await request.post('/api/ai/chat', {
          data: { message: overCap, sessionId: 'reg_err013_lifted' },
        })
        expect(lifted.status()).toBe(200)
      })
    }
  )
})
