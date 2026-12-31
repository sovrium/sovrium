/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { MEETING_RECORDING, readAudioFixture } from '@/specs/fixtures/audio'
import type { AppEncoded } from '@/domain/models/app'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Chat Rate Limiting
 *
 * Source: docs/user-stories/as-developer/ai/chat/rate-limiting.md
 */

/** Three calls in a row, answered by their status codes. */
const threeStatuses = async (
  call: () => Promise<{ readonly status: () => number }>
): Promise<readonly number[]> => [
  (await call()).status(),
  (await call()).status(),
  (await call()).status(),
]

/** A support desk whose assistant takes dictation, uploaded quotes and FAQ searches. */
const budgetDesk: AppEncoded = {
  name: 'support-desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  buckets: [{ name: 'chat-uploads' }],
  tables: [{ id: 1, name: 'faq', fields: [{ id: 1, name: 'answer', type: 'long-text' }] }],
  agents: [
    {
      name: 'support',
      role: 'member',
      systemPrompt: 'You answer customer questions from the FAQ.',
      knowledge: { tables: [{ table: 'faq', fields: ['answer'] }] },
    },
  ],
  pages: [
    {
      name: 'assistant',
      path: '/assistant',
      components: [
        {
          type: 'ai-chat',
          id: 'support-chat',
          agent: 'support',
          voiceInput: { mode: 'draft', language: 'fr' },
          attachments: { bucket: 'chat-uploads', accept: ['text/csv'], maxSizeMb: 1 },
        },
      ],
    },
  ],
}

test.describe('US-AI-CHAT-RATE-LIMITING: Chat Rate Limiting', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-CHAT-RATE-001: Chat enforces per-user message rate limit',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A configured app with rate limiting (low limit for testing)
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { AI_CHAT_RATE_LIMIT: '3', AI_CHAT_RATE_WINDOW: '60' } }
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('test', 'OK')

      // WHEN: User sends more messages than the rate limit
      const responses = []
      for (let i = 0; i < 5; i++) {
        const r = await request.post('/api/ai/chat', {
          data: { message: `Message ${i}`, sessionId: `rate001_${i}` },
        })
        responses.push(r.status())
      }

      // THEN: Some requests are rate-limited
      expect(responses.filter((s) => s === 429).length).toBeGreaterThanOrEqual(1)
      const requests = await ai.getChatRequests()
      expect(requests).toHaveLength(3)
    }
  )

  test(
    'APP-AI-CHAT-RATE-002: Rate-limited request returns 429 with Retry-After header',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: App with low rate limit
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { AI_CHAT_RATE_LIMIT: '1', AI_CHAT_RATE_WINDOW: '60' } }
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('test', 'OK')

      // WHEN: User exceeds rate limit
      await request.post('/api/ai/chat', {
        data: { message: 'First', sessionId: 'rate002_1' },
      })
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Second', sessionId: 'rate002_2' },
      })

      // THEN: 429 with Retry-After header
      expect(response.status()).toBe(429)
      expect(response.headers()['retry-after']).toBeDefined()
      const requests = await ai.getChatRequests()
      expect(requests).toHaveLength(1)
    }
  )

  test(
    'APP-AI-CHAT-RATE-003: Rate limit resets after the configured window expires',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: App with very short rate window (1 second)
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { AI_CHAT_RATE_LIMIT: '1', AI_CHAT_RATE_WINDOW: '1' } }
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('test', 'OK')

      // WHEN: User hits rate limit, then waits
      await request.post('/api/ai/chat', {
        data: { message: 'First', sessionId: 'rate003_1' },
      })
      const limited = await request.post('/api/ai/chat', {
        data: { message: 'Second', sessionId: 'rate003_2' },
      })
      expect(limited.status()).toBe(429)

      // Wait for window to expire
      await new Promise((resolve) => setTimeout(resolve, 1500))

      const afterReset = await request.post('/api/ai/chat', {
        data: { message: 'Third', sessionId: 'rate003_3' },
      })

      // THEN: Request succeeds after window reset
      expect(afterReset.status()).toBe(200)
      const requests = await ai.getChatRequests()
      expect(requests).toHaveLength(2)
    }
  )

  test(
    'APP-AI-CHAT-RATE-004: Rate limit threshold is configurable via AI_CHAT_RATE_LIMIT',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: App with rate limit set to 5
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { AI_CHAT_RATE_LIMIT: '5', AI_CHAT_RATE_WINDOW: '60' } }
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('test', 'OK')

      // WHEN: User sends exactly 5 messages
      const responses = []
      for (let i = 0; i < 5; i++) {
        const r = await request.post('/api/ai/chat', {
          data: { message: `Msg ${i}`, sessionId: `rate004_${i}` },
        })
        responses.push(r.status())
      }

      // THEN: All 5 succeed, 6th is rate-limited
      expect(responses.every((s) => s === 200)).toBe(true)
      const sixth = await request.post('/api/ai/chat', {
        data: { message: 'Sixth', sessionId: 'rate004_6' },
      })
      expect(sixth.status()).toBe(429)
      const requests = await ai.getChatRequests()
      expect(requests).toHaveLength(5)
    }
  )

  test(
    'APP-AI-CHAT-RATE-005: Rate limit window is configurable via AI_CHAT_RATE_WINDOW',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: App with 2-second rate window
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { AI_CHAT_RATE_LIMIT: '1', AI_CHAT_RATE_WINDOW: '2' } }
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('test', 'OK')

      // WHEN: User hits limit and waits 2.5 seconds
      await request.post('/api/ai/chat', {
        data: { message: 'First', sessionId: 'rate005_1' },
      })
      await new Promise((resolve) => setTimeout(resolve, 2500))
      const response = await request.post('/api/ai/chat', {
        data: { message: 'After window', sessionId: 'rate005_2' },
      })

      // THEN: Request succeeds
      expect(response.status()).toBe(200)
      const requests = await ai.getChatRequests()
      expect(requests).toHaveLength(2)
    }
  )

  test(
    'APP-AI-CHAT-RATE-006: Different users have independent rate limit counters',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: App with low rate limit and two users
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { AI_CHAT_RATE_LIMIT: '1', AI_CHAT_RATE_WINDOW: '60' } }
      )
      await ai.seedResponse('test', 'OK')

      // Create two separate users
      await createAuthenticatedUser({
        email: 'user1@test.example',
        password: 'Pass123!',
        name: 'User1',
      })
      const r1 = await request.post('/api/ai/chat', {
        data: { message: 'User1 msg', sessionId: 'rate006_u1' },
      })

      // WHEN: Second user sends a message (different session)
      await createAuthenticatedUser({
        email: 'user2@test.example',
        password: 'Pass123!',
        name: 'User2',
      })
      const r2 = await request.post('/api/ai/chat', {
        data: { message: 'User2 msg', sessionId: 'rate006_u2' },
      })

      // THEN: Both succeed (independent counters)
      expect(r1.status()).toBe(200)
      expect(r2.status()).toBe(200)
      const requests = await ai.getChatRequests()
      expect(requests).toHaveLength(2)
    }
  )

  test(
    'APP-AI-CHAT-RATE-007: Rate limit response includes remaining quota information',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: App with rate limit
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { AI_CHAT_RATE_LIMIT: '5', AI_CHAT_RATE_WINDOW: '60' } }
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('test', 'OK')

      // WHEN: User sends a message
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Quota check', sessionId: 'rate007' },
      })

      // THEN: Response headers include rate limit info
      expect(response.status()).toBe(200)
      expect(response.headers()['x-ratelimit-remaining']).toBeDefined()
      const requests = await ai.getChatRequests()
      expect(requests).toHaveLength(1)
    }
  )

  test(
    'APP-AI-CHAT-RATE-008: Agent API calls respect same rate limits as user chat',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai }) => {
      // GIVEN: App with low rate limit and an agent
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          agents: [
            {
              name: 'fast-agent',
              role: 'member',
              systemPrompt: 'Fast agent.',
            },
          ],
        },
        { env: { AI_CHAT_RATE_LIMIT: '2', AI_CHAT_RATE_WINDOW: '60' } }
      )
      // Invoking an agent needs a session (APP-AI-AGENT-PERMS-012); the subject
      // here is the rate limiter, not who may call.
      await createAuthenticatedMember({ email: 'member@example.com' })
      await ai.seedResponse('test', 'OK')

      // WHEN: Agent makes rapid requests
      const responses = []
      for (let i = 0; i < 5; i++) {
        const r = await request.post('/api/agents/fast-agent/execute', {
          data: { message: `Agent msg ${i}` },
        })
        responses.push(r.status())
      }

      // THEN: Agent is also rate-limited
      expect(responses).toContain(429)
      const requests = await ai.getChatRequests()
      expect(requests).toHaveLength(2)
    }
  )

  test(
    'APP-AI-CHAT-RATE-009: The streamed chat counts against the same per-user limit as the buffered chat, and over it answers the same 429 before any model call',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A limit of two messages a minute, and a user who chats on both transports
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { AI_CHAT_RATE_LIMIT: '2', AI_CHAT_RATE_WINDOW: '60' } }
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('invoice', 'Invoice F-2026-041 is unpaid.')
      await ai.seedStreamResponse('quote', ['Quote Q-2026-018', ' was signed on 2 March.'])

      // WHEN: She asks once on the stream, then once on the buffered chat
      const firstStreamed = await request.post('/api/ai/chat/stream', {
        data: { message: 'Is quote Q-2026-018 signed?', sessionId: 'rate009_a' },
      })
      expect(firstStreamed.status()).toBe(200)
      expect(await firstStreamed.text()).toContain('[DONE]')
      const buffered = await request.post('/api/ai/chat', {
        data: { message: 'Is invoice F-2026-041 paid?', sessionId: 'rate009_b' },
      })
      expect(buffered.status()).toBe(200)

      // AND: A third time on the stream
      const overStreamed = await request.post('/api/ai/chat/stream', {
        data: { message: 'And is quote Q-2026-019 signed?', sessionId: 'rate009_c' },
      })

      // THEN: The stream refuses it — the first streamed message and the buffered one
      // used up the one window both transports share — with a 429 and a Retry-After
      expect(overStreamed.status()).toBe(429)
      expect(Number(overStreamed.headers()['retry-after'])).toBeGreaterThan(0)

      // AND: The refusal is the buffered chat's own, word for word
      const overBuffered = await request.post('/api/ai/chat', {
        data: { message: 'And invoice F-2026-044?', sessionId: 'rate009_d' },
      })
      expect(overBuffered.status()).toBe(429)
      expect(await overStreamed.json()).toEqual(await overBuffered.json())

      // AND: Only the two messages within the limit reached the model
      expect(await ai.getChatRequests()).toHaveLength(2)
    }
  )

  test(
    'APP-AI-CHAT-RATE-010: On a hosted model provider a signed-in user is limited to 60 chat messages a minute when AI_CHAT_RATE_LIMIT is unset, a local Ollama model is not limited, and AI_CHAT_RATE_LIMIT=0 lifts the limit',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      test.setTimeout(180_000)
      const supportDesk = {
        name: 'support-desk',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
      }

      /** Send 61 questions in a row and return each answer's status. */
      const askSixtyOneTimes = async (sessionPrefix: string): Promise<readonly number[]> => {
        const statuses: number[] = []
        for (let i = 0; i < 61; i++) {
          const response = await request.post('/api/ai/chat', {
            data: {
              message: `Is order SO-2026-${String(100 + i)} shipped?`,
              sessionId: `${sessionPrefix}_${i}`,
            },
          })
          statuses.push(response.status())
        }
        return statuses
      }

      // GIVEN: an app whose chat answers through a hosted provider (the harness
      // default is AI_PROVIDER=openai), with AI_CHAT_RATE_LIMIT left unset
      await startServerWithSchema(supportDesk)
      await createAuthenticatedUser({
        email: 'ines.moreau@support.example',
        password: 'Pass123!',
        name: 'Inès Moreau',
      })
      await ai.seedResponse('shipped', 'It left the warehouse this morning.')

      // WHEN: she sends 61 questions within the same minute
      const hosted = await askSixtyOneTimes('rate010_hosted')

      // THEN: the first 60 are answered and the 61st is refused with 429 and a Retry-After
      expect(hosted.slice(0, 60)).toEqual(Array.from({ length: 60 }, () => 200))
      expect(hosted[60]).toBe(429)
      const refused = await request.post('/api/ai/chat', {
        data: { message: 'And order SO-2026-200?', sessionId: 'rate010_hosted_retry' },
      })
      expect(refused.status()).toBe(429)
      expect(Number(refused.headers()['retry-after'])).toBeGreaterThan(0)

      // AND: only the 60 admitted questions reached the model
      expect(await ai.getChatRequests()).toHaveLength(60)

      // GIVEN: the same app answering through a local Ollama model instead
      await startServerWithSchema(supportDesk, {
        freshDatabase: true,
        env: ai.getEnv({ provider: 'ollama' }),
      })
      await createAuthenticatedUser({
        email: 'paul.girard@support.example',
        password: 'Pass123!',
        name: 'Paul Girard',
      })
      await ai.seedResponse('shipped', 'It left the warehouse this morning.')

      // WHEN: he sends 61 questions within the same minute
      const local = await askSixtyOneTimes('rate010_local')

      // THEN: every one is answered — a local model costs nothing per question
      expect(local).toEqual(Array.from({ length: 61 }, () => 200))

      // GIVEN: the hosted provider again, with the limit lifted on purpose
      await startServerWithSchema(supportDesk, {
        freshDatabase: true,
        env: { AI_CHAT_RATE_LIMIT: '0' },
      })
      await createAuthenticatedUser({
        email: 'lea.fontaine@support.example',
        password: 'Pass123!',
        name: 'Léa Fontaine',
      })
      await ai.seedResponse('shipped', 'It left the warehouse this morning.')

      // WHEN: she sends 61 questions within the same minute
      const lifted = await askSixtyOneTimes('rate010_lifted')

      // THEN: every one is answered
      expect(lifted).toEqual(Array.from({ length: 61 }, () => 200))
    }
  )

  test(
    'APP-AI-CHAT-RATE-011: The per-user budget reaches every AI surface a person can call, so transcription, attachment upload and knowledge search each answer 429 with Retry-After once it is spent, while another person is unaffected',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: a support desk whose assistant takes dictation, takes uploaded
      // quotes and searches the FAQ, with a per-user budget of two calls a minute
      await ai.seedTranscription('Où en est ma commande SO-2026-114 ?', { language: 'fr' })
      await ai.seedEmbedding('refund', [0.9, 0.1, 0.0])
      await startServerWithSchema(budgetDesk, {
        env: { ...ai.getSpeechEnv(), AI_CHAT_RATE_LIMIT: '2', AI_CHAT_RATE_WINDOW: '60' },
      })

      const transcribe = () =>
        request.post('/api/ai/transcriptions', {
          multipart: {
            file: {
              name: 'question.wav',
              mimeType: 'audio/wav',
              buffer: readAudioFixture(MEETING_RECORDING),
            },
            language: 'fr',
          },
        })
      const upload = (n: number) =>
        request.post('/api/ai/chat/attachments?chat=support-chat', {
          multipart: {
            file: {
              name: `order-${String(n)}.csv`,
              mimeType: 'text/csv',
              buffer: Buffer.from('order,status\nSO-2026-114,shipped\n'),
            },
          },
        })
      const search = () =>
        request.post('/api/ai/rag/search', {
          data: { query: 'How do I get a refund?', agent: 'support' },
        })

      // WHEN: Inès dictates three questions in the same minute
      await createAuthenticatedUser({ email: 'ines.moreau@support.example', password: 'Pass123!' })
      const dictated = [await transcribe(), await transcribe(), await transcribe()]

      // THEN: the third is refused before the speech endpoint is contacted
      expect(dictated.map((r) => r.status())).toEqual([200, 200, 429])
      expect(Number(dictated[2]!.headers()['retry-after'])).toBeGreaterThan(0)
      expect(await ai.getTranscriptionRequests()).toHaveLength(2)

      // WHEN: Paul attaches three order exports in the same minute
      await createAuthenticatedUser({ email: 'paul.girard@support.example', password: 'Pass123!' })
      const uploaded = [await upload(1), await upload(2), await upload(3)]

      // THEN: the third is refused
      expect(uploaded.map((r) => r.status())).toEqual([201, 201, 429])
      expect(Number(uploaded[2]!.headers()['retry-after'])).toBeGreaterThan(0)

      // WHEN: Léa searches the knowledge base three times in the same minute
      await createAuthenticatedUser({ email: 'lea.fontaine@support.example', password: 'Pass123!' })
      const embeddingsBefore = (await ai.getEmbeddingRequests()).length
      const searched = [await search(), await search(), await search()]

      // THEN: the third is refused, and only the two admitted searches asked the
      // provider for an embedding
      expect(searched.map((r) => r.status())).toEqual([200, 200, 429])
      expect(Number(searched[2]!.headers()['retry-after'])).toBeGreaterThan(0)
      expect((await ai.getEmbeddingRequests()).length - embeddingsBefore).toBe(2)

      // WHEN (control): Hugo, who has spent nothing, searches once
      await createAuthenticatedUser({ email: 'hugo.benali@support.example', password: 'Pass123!' })

      // THEN (control): his search is answered — the budget is per person
      expect((await search()).status()).toBe(200)
    }
  )

  test(
    'APP-AI-CHAT-RATE-012: A chat addressed to a named agent, at /api/agents/{name}/chat or at /api/ai/agents/{name}/chat, counts against the same per-user limit as the chat and over it answers 429 with Retry-After before any model call',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai }) => {
      // GIVEN: A limit of two messages a minute, a support agent, and Léa, a member
      await startServerWithSchema(
        {
          name: 'support-desk',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          agents: [
            {
              name: 'support',
              role: 'member',
              systemPrompt: 'You answer customer questions about orders.',
            },
          ],
        },
        { env: { AI_CHAT_RATE_LIMIT: '2', AI_CHAT_RATE_WINDOW: '60' } }
      )
      await createAuthenticatedMember({ email: 'lea.martin@support.example', password: 'Pass123!' })
      await ai.seedResponse('order', 'Order 4471 shipped on Tuesday.')

      // WHEN: She spends her two messages, once on the chat and once on the agent's own address
      const onChat = await request.post('/api/ai/chat', {
        data: { message: 'Where is order 4471?', sessionId: 'rate012_a', agent: 'support' },
      })
      const onAgent = await request.post('/api/agents/support/chat', {
        data: { message: 'And has order 4471 been paid?' },
      })

      // THEN (control): both are answered — the two addresses reach the agent
      expect(onChat.status()).toBe(200)
      expect(onAgent.status()).toBe(200)

      // WHEN: She asks a third time, on each named-agent address
      const overAgent = await request.post('/api/agents/support/chat', {
        data: { message: 'When will order 4472 ship?' },
      })
      const overAgentMemory = await request.post('/api/ai/agents/support/chat', {
        data: { message: 'When will order 4473 ship?' },
      })

      // THEN: Both are refused with 429 and a Retry-After, as the chat refuses her
      expect(overAgent.status()).toBe(429)
      expect(Number(overAgent.headers()['retry-after'])).toBeGreaterThan(0)
      expect(overAgentMemory.status()).toBe(429)
      expect(Number(overAgentMemory.headers()['retry-after'])).toBeGreaterThan(0)

      // AND: Only the two messages within the limit reached the model
      expect(await ai.getChatRequests()).toHaveLength(2)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-CHAT-RATE-REGRESSION: full rate limiting workflow',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedMember,
      signIn,
      request,
      ai,
    }) => {
      test.setTimeout(180_000)

      // The rate limiter is configured ENTIRELY through env, which is fixed at
      // boot -- so the criteria below that vary the threshold or the window each
      // re-boot with their own env and sign the same user back in. The steps
      // assert STATUS CODES rather than `ai.getChatRequests()` lengths: the mock
      // is shared across this whole test, so an absolute request count would
      // measure the steps before it as much as the one under test.
      //
      // GIVEN: App with rate limiting
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { AI_CHAT_RATE_LIMIT: '3', AI_CHAT_RATE_WINDOW: '60' } }
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('test', 'OK')

      await test.step('APP-AI-CHAT-RATE-001: enforces per-user rate limit', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'First', sessionId: 'reg_rate001' },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-CHAT-RATE-007: includes remaining quota', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Second', sessionId: 'reg_rate007' },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-CHAT-RATE-002: 429 with Retry-After', async () => {
        // Send enough to trigger limit
        await request.post('/api/ai/chat', {
          data: { message: 'Third', sessionId: 'reg_rate002a' },
        })
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Fourth', sessionId: 'reg_rate002b' },
        })
        expect(r.status()).toBe(429)
      })

      const rebootWithRateEnv = async (env: Record<string, string>): Promise<void> => {
        await startServerWithSchema(
          { name: 'test-app', auth: { strategies: [{ type: 'emailAndPassword' }] } },
          { env }
        )
        // The user survives the re-boot in the shared database, so this is a
        // sign-IN: a second sign-up on the same address fails.
        await signIn({ email: 'u@test.example', password: 'Pass123!' })
        await ai.seedResponse('test', 'OK')
      }

      await test.step('APP-AI-CHAT-RATE-004: the threshold is configurable via AI_CHAT_RATE_LIMIT', async () => {
        await rebootWithRateEnv({ AI_CHAT_RATE_LIMIT: '5', AI_CHAT_RATE_WINDOW: '60' })

        // FIVE succeed under a limit of 5 -- one more than the shared boot's 3
        // allows, so this cannot pass against the previous configuration.
        const statuses: number[] = []
        for (let i = 0; i < 5; i++) {
          const r = await request.post('/api/ai/chat', {
            data: { message: `Msg ${i}`, sessionId: `reg_rate004_${i}` },
          })
          statuses.push(r.status())
        }
        expect(statuses.every((status) => status === 200)).toBe(true)

        const sixth = await request.post('/api/ai/chat', {
          data: { message: 'Sixth', sessionId: 'reg_rate004_6' },
        })
        expect(sixth.status()).toBe(429)
      })

      await test.step('APP-AI-CHAT-RATE-003: the limit resets once the configured window expires', async () => {
        await rebootWithRateEnv({ AI_CHAT_RATE_LIMIT: '1', AI_CHAT_RATE_WINDOW: '1' })

        await request.post('/api/ai/chat', {
          data: { message: 'First', sessionId: 'reg_rate003_1' },
        })
        const limited = await request.post('/api/ai/chat', {
          data: { message: 'Second', sessionId: 'reg_rate003_2' },
        })
        expect(limited.status()).toBe(429)

        // A real wait, past the 1s window.
        await new Promise((resolve) => setTimeout(resolve, 1500))

        const afterReset = await request.post('/api/ai/chat', {
          data: { message: 'Third', sessionId: 'reg_rate003_3' },
        })
        // The 429 above is what makes this 200 meaningful: the counter reset
        // rather than the limiter never having engaged.
        expect(afterReset.status()).toBe(200)
      })

      await test.step('APP-AI-CHAT-RATE-005: the window length is configurable via AI_CHAT_RATE_WINDOW', async () => {
        await rebootWithRateEnv({ AI_CHAT_RATE_LIMIT: '1', AI_CHAT_RATE_WINDOW: '2' })

        await request.post('/api/ai/chat', {
          data: { message: 'First', sessionId: 'reg_rate005_1' },
        })

        // Still inside the 2s window: the limiter must hold. Without this the
        // step would pass under ANY window, including the 1s one above.
        const inside = await request.post('/api/ai/chat', {
          data: { message: 'Too soon', sessionId: 'reg_rate005_early' },
        })
        expect(inside.status()).toBe(429)

        await new Promise((resolve) => setTimeout(resolve, 2500))
        const after = await request.post('/api/ai/chat', {
          data: { message: 'After window', sessionId: 'reg_rate005_2' },
        })
        expect(after.status()).toBe(200)
      })

      await test.step('APP-AI-CHAT-RATE-006: different users have independent counters', async () => {
        await startServerWithSchema(
          { name: 'test-app', auth: { strategies: [{ type: 'emailAndPassword' }] } },
          { env: { AI_CHAT_RATE_LIMIT: '1', AI_CHAT_RATE_WINDOW: '60' } }
        )
        await ai.seedResponse('test', 'OK')

        await createAuthenticatedUser({
          email: 'rate006-user1@test.example',
          password: 'Pass123!',
          name: 'User1',
        })
        const first = await request.post('/api/ai/chat', {
          data: { message: 'User1 msg', sessionId: 'reg_rate006_u1' },
        })
        expect(first.status()).toBe(200)

        // The SAME user's second message would be 429 under a limit of 1 -- that
        // is what makes user 2's 200 below evidence of a per-user counter rather
        // than of no counter at all.
        const firstAgain = await request.post('/api/ai/chat', {
          data: { message: 'User1 again', sessionId: 'reg_rate006_u1b' },
        })
        expect(firstAgain.status()).toBe(429)

        await createAuthenticatedUser({
          email: 'rate006-user2@test.example',
          password: 'Pass123!',
          name: 'User2',
        })
        const second = await request.post('/api/ai/chat', {
          data: { message: 'User2 msg', sessionId: 'reg_rate006_u2' },
        })
        expect(second.status()).toBe(200)
      })

      await test.step('APP-AI-CHAT-RATE-008: agent API calls respect the same rate limits as user chat', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            agents: [{ name: 'fast-agent', role: 'member', systemPrompt: 'Fast agent.' }],
          },
          { env: { AI_CHAT_RATE_LIMIT: '2', AI_CHAT_RATE_WINDOW: '60' } }
        )
        // Invoking an agent needs a session (APP-AI-AGENT-PERMS-012); the subject
        // here is the limiter, not who may call.
        await createAuthenticatedMember({ email: 'rate008-member@example.com' })
        await ai.seedResponse('test', 'OK')

        const statuses: number[] = []
        for (let i = 0; i < 5; i++) {
          const r = await request.post('/api/agents/fast-agent/execute', {
            data: { message: `Agent msg ${i}` },
          })
          statuses.push(r.status())
        }
        // The agent route shares the chat limiter rather than carrying its own
        // (or none).
        expect(statuses).toContain(429)
        // ...and the first calls DID get through, so the 429 is the cap and not
        // the route being closed.
        expect(statuses[0]).toBe(200)
      })

      await test.step('APP-AI-CHAT-RATE-009: the stream and the buffered chat share one per-user limit', async () => {
        await startServerWithSchema(
          { name: 'test-app', auth: { strategies: [{ type: 'emailAndPassword' }] } },
          { env: { AI_CHAT_RATE_LIMIT: '2', AI_CHAT_RATE_WINDOW: '60' } }
        )
        // A user of her own: the counter is per user, and the shared database
        // still holds the addresses the steps above signed up.
        await createAuthenticatedUser({
          email: 'rate009-user@test.example',
          password: 'Pass123!',
          name: 'User',
        })
        await ai.seedResponse('invoice', 'Invoice F-2026-041 is unpaid.')
        await ai.seedStreamResponse('quote', ['Quote Q-2026-018 was signed on 2 March.'])
        const before = (await ai.getChatRequests()).length

        const first = await request.post('/api/ai/chat/stream', {
          data: { message: 'Is quote Q-2026-018 signed?', sessionId: 'reg_rate009_a' },
        })
        expect(first.status()).toBe(200)
        await first.text()
        const buffered = await request.post('/api/ai/chat', {
          data: { message: 'Is invoice F-2026-041 paid?', sessionId: 'reg_rate009_b' },
        })
        expect(buffered.status()).toBe(200)

        const overStreamed = await request.post('/api/ai/chat/stream', {
          data: { message: 'And is quote Q-2026-019 signed?', sessionId: 'reg_rate009_c' },
        })
        expect(overStreamed.status()).toBe(429)
        expect(overStreamed.headers()['retry-after']).toBeDefined()
        expect((await ai.getChatRequests()).length - before).toBe(2)
      })

      await test.step('APP-AI-CHAT-RATE-010: On a hosted model provider a signed-in user is limited to 60 chat messages a minute when AI_CHAT_RATE_LIMIT is unset, a local Ollama model is not limited, and AI_CHAT_RATE_LIMIT=0 lifts the limit', async () => {
        const supportDesk = {
          name: 'support-desk',
          auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        }
        const askSixtyOneTimes = async (sessionPrefix: string): Promise<readonly number[]> => {
          const statuses: number[] = []
          for (let i = 0; i < 61; i++) {
            const response = await request.post('/api/ai/chat', {
              data: {
                message: `Is order SO-2026-${String(100 + i)} shipped?`,
                sessionId: `${sessionPrefix}_${i}`,
              },
            })
            statuses.push(response.status())
          }
          return statuses
        }

        // Hosted provider (the harness default), AI_CHAT_RATE_LIMIT unset — blanked,
        // since the steps above set it and a boot's env carries to the next
        await startServerWithSchema(supportDesk, {
          freshDatabase: true,
          env: { AI_CHAT_RATE_LIMIT: '' },
        })
        await createAuthenticatedUser({ email: 'ines10@support.example', password: 'Pass123!' })
        await ai.seedResponse('shipped', 'It left the warehouse this morning.')
        const before = (await ai.getChatRequests()).length
        const hosted = await askSixtyOneTimes('reg_rate010_hosted')
        expect(hosted.slice(0, 60)).toEqual(Array.from({ length: 60 }, () => 200))
        expect(hosted[60]).toBe(429)
        const refused = await request.post('/api/ai/chat', {
          data: { message: 'And order SO-2026-200?', sessionId: 'reg_rate010_retry' },
        })
        expect(refused.status()).toBe(429)
        expect(Number(refused.headers()['retry-after'])).toBeGreaterThan(0)
        expect((await ai.getChatRequests()).length - before).toBe(60)

        // A local Ollama model is not limited
        await startServerWithSchema(supportDesk, {
          freshDatabase: true,
          env: ai.getEnv({ provider: 'ollama' }),
        })
        await createAuthenticatedUser({ email: 'paul10@support.example', password: 'Pass123!' })
        await ai.seedResponse('shipped', 'It left the warehouse this morning.')
        expect(await askSixtyOneTimes('reg_rate010_local')).toEqual(
          Array.from({ length: 61 }, () => 200)
        )

        // The hosted provider with the limit lifted on purpose
        await startServerWithSchema(supportDesk, {
          freshDatabase: true,
          env: { AI_CHAT_RATE_LIMIT: '0' },
        })
        await createAuthenticatedUser({ email: 'lea10@support.example', password: 'Pass123!' })
        await ai.seedResponse('shipped', 'It left the warehouse this morning.')
        expect(await askSixtyOneTimes('reg_rate010_lifted')).toEqual(
          Array.from({ length: 61 }, () => 200)
        )
      })

      await test.step('APP-AI-CHAT-RATE-011: transcription, attachment upload and knowledge search each answer 429 once the per-user budget is spent', async () => {
        await ai.seedTranscription('Où en est ma commande SO-2026-114 ?', { language: 'fr' })
        await ai.seedEmbedding('refund', [0.9, 0.1, 0.0])
        await startServerWithSchema(budgetDesk, {
          freshDatabase: true,
          env: { ...ai.getSpeechEnv(), AI_CHAT_RATE_LIMIT: '2', AI_CHAT_RATE_WINDOW: '60' },
        })
        await createAuthenticatedUser({ email: 'ines011@support.example', password: 'Pass123!' })
        expect(
          await threeStatuses(() =>
            request.post('/api/ai/transcriptions', {
              multipart: {
                file: {
                  name: 'question.wav',
                  mimeType: 'audio/wav',
                  buffer: readAudioFixture(MEETING_RECORDING),
                },
                language: 'fr',
              },
            })
          )
        ).toEqual([200, 200, 429])
        expect(
          await threeStatuses(() =>
            request.post('/api/ai/chat/attachments?chat=support-chat', {
              multipart: {
                file: {
                  name: 'order.csv',
                  mimeType: 'text/csv',
                  buffer: Buffer.from('order,status\nSO-2026-114,shipped\n'),
                },
              },
            })
          )
        ).toEqual([201, 201, 429])
        expect(
          await threeStatuses(() =>
            request.post('/api/ai/rag/search', {
              data: { query: 'How do I get a refund?', agent: 'support' },
            })
          )
        ).toEqual([200, 200, 429])
      })

      await test.step('APP-AI-CHAT-RATE-012: a chat addressed to a named agent counts against the same per-user limit', async () => {
        await startServerWithSchema(
          {
            name: 'support-desk',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            agents: [
              {
                name: 'support',
                role: 'member',
                systemPrompt: 'You answer customer questions about orders.',
              },
            ],
          },
          { env: { AI_CHAT_RATE_LIMIT: '2', AI_CHAT_RATE_WINDOW: '60' } }
        )
        await createAuthenticatedMember({
          email: 'lea012.martin@support.example',
          password: 'Pass123!',
        })
        await ai.seedResponse('order', 'Order 4471 shipped on Tuesday.')
        const onChat = await request.post('/api/ai/chat', {
          data: { message: 'Where is order 4471?', sessionId: 'reg_rate012_a', agent: 'support' },
        })
        const onAgent = await request.post('/api/agents/support/chat', {
          data: { message: 'And has order 4471 been paid?' },
        })
        expect(onChat.status()).toBe(200)
        expect(onAgent.status()).toBe(200)
        const overAgent = await request.post('/api/agents/support/chat', {
          data: { message: 'When will order 4472 ship?' },
        })
        const overAgentMemory = await request.post('/api/ai/agents/support/chat', {
          data: { message: 'When will order 4473 ship?' },
        })
        expect(overAgent.status()).toBe(429)
        expect(Number(overAgent.headers()['retry-after'])).toBeGreaterThan(0)
        expect(overAgentMemory.status()).toBe(429)
        expect(Number(overAgentMemory.headers()['retry-after'])).toBeGreaterThan(0)
      })
    }
  )
})
