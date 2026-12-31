/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import { startChatCompletionsProvider, textReply } from '@/specs/helpers/chat-completions-provider'
import type { AiTestRequest } from '@/specs/fixtures/ai'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for deterministic structured AI answers on a tuned instance.
 *
 * User Story: US-AI-DETERMINISTIC-STRUCTURED-ANSWERS
 * (docs/user-stories/as-developer/ai/deterministic-structured-answers.md)
 *
 * The home stories of each AI step and field check temperature 0 on an instance
 * with default settings. This file checks the operator's tuned defaults
 * (`AI_TEMPERATURE`, `AI_MAX_TOKENS`) reach the creative answers only.
 */

/** An operator who tuned the defaults for creative writing. */
const tunedOperatorEnv = { AI_TEMPERATURE: '0.9', AI_MAX_TOKENS: '2000' }

const TICKET_SUBJECT = 'Refund the second payment taken for order 4471'
const ARTICLE_BODY =
  'The harbour authority opened a third container terminal, doubling the night shift.'

/**
 * A support desk whose tickets are filed under a department by an AI field,
 * routed by a classify step, and whose newsletter articles carry an AI summary.
 */
const supportDeskApp = {
  name: 'harbour-support-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'tickets',
      fields: [
        { id: 1, name: 'subject', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'department',
          type: 'ai-categorize' as const,
          sourceFields: ['subject'],
          categories: ['billing', 'technical', 'general'],
          computeOn: 'create' as const,
        },
      ],
      permissions: { read: 'all' as const },
    },
    {
      id: 2,
      name: 'articles',
      fields: [
        { id: 1, name: 'body', type: 'long-text' as const },
        {
          id: 2,
          name: 'summary',
          type: 'ai-summary' as const,
          sourceFields: ['body'],
          computeOn: 'create' as const,
        },
      ],
      permissions: { read: 'all' as const },
    },
  ],
  automations: [
    {
      name: 'route-ticket',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'routeTicket',
          type: 'ai' as const,
          operator: 'classify' as const,
          props: {
            prompt: 'Route this support ticket to a queue',
            input: '{{trigger.data.message}}',
            categories: ['bug', 'feature-request', 'question', 'billing'],
          },
        },
        respondWithStepOutput('{{steps.routeTicket}}'),
      ],
    },
  ],
}

/**
 * A server the operator chose, on the OpenAI-compatible wire. Nothing tells the
 * engine how long an answer this model can write.
 */
const startOwnServer = () =>
  startChatCompletionsProvider({
    model: 'workshop-model-7b',
    usage: { prompt_tokens: 40, completion_tokens: 2, total_tokens: 42 },
    reply: () => textReply('billing'),
  })

/** The desk on that server, with no `AI_MAX_TOKENS`. */
const ownServerEnv = (baseUrl: string) => ({
  AI_PROVIDER: 'openai-compatible',
  AI_BASE_URL: baseUrl,
  AI_API_KEY: 'test-own-server-key',
  AI_MODEL: 'workshop-model-7b',
})

/** The provider calls whose messages mention `text`. */
const callsMentioning = (calls: readonly AiTestRequest[], text: string): readonly AiTestRequest[] =>
  calls.filter((call) => (call.messages ?? []).some((m) => m.content.includes(text)))

test.describe('US-AI-DETERMINISTIC-STRUCTURED-ANSWERS: The operator defaults reach only creative answers', () => {
  // ============================================================================
  // @spec tests - one per acceptance criterion
  // ============================================================================

  test(
    'APP-AI-DETERMINISTIC-STRUCTURED-ANSWERS-001: an ai-categorize field on an instance tuned to temperature 0.9 is still asked with temperature 0 and has the 2,000 tokens the operator allows',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: a support desk on an instance whose operator raised both defaults
      await ai.seedResponse('Refund', 'billing')
      await startServerWithSchema(supportDeskApp, { env: tunedOperatorEnv })

      // WHEN: a ticket is filed
      await executeQuery('INSERT INTO tickets (subject) VALUES ($1)', [TICKET_SUBJECT])

      // THEN: the department is asked deterministically, with the limit the operator set
      await ai.waitForChatRequest({ minCount: 1, timeoutMs: 10_000 })
      const asked = callsMentioning(await ai.getRequests(), TICKET_SUBJECT)
      expect(asked.length).toBeGreaterThan(0)
      for (const call of asked) {
        expect(call.temperature).toBe(0)
        expect(call.body.max_completion_tokens).toBe(2000)
      }
    }
  )

  test(
    'APP-AI-DETERMINISTIC-STRUCTURED-ANSWERS-002: a classify step on an instance tuned to temperature 0.9 is still asked with temperature 0 and has the 2,000 tokens the operator allows',
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: the same desk and the same tuned instance
      await ai.seedResponse('refund', 'billing')
      await startServerWithSchema(supportDeskApp, { env: tunedOperatorEnv })
      await createAuthenticatedAdmin()

      // WHEN: a ticket is routed by the classify step
      const message = 'Please refund the double charge on invoice 2210'
      const routed = await request.post('/api/automations/route-ticket/webhook', {
        data: { message },
      })

      // THEN: the step answers its queue, asked deterministically
      expect(routed.status()).toBe(200)
      expect((await routed.json()).output?.category).toBe('billing')
      const asked = callsMentioning(await ai.getRequests(), message)
      expect(asked).toHaveLength(1)
      expect(asked[0]?.temperature).toBe(0)
      expect(asked[0]?.body.max_completion_tokens).toBe(2000)
    }
  )

  test(
    'APP-AI-DETERMINISTIC-STRUCTURED-ANSWERS-003: an ai-summary field declaring no temperature is asked with the operator temperature 0.9',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: the same desk and the same tuned instance
      await ai.seedResponse('container terminal', 'A third terminal doubles the night shift.')
      await startServerWithSchema(supportDeskApp, { env: tunedOperatorEnv })

      // WHEN: an article is written
      await executeQuery('INSERT INTO articles (body) VALUES ($1)', [ARTICLE_BODY])

      // THEN: the summary, a creative answer, is asked with the operator's temperature
      await ai.waitForChatRequest({ minCount: 1, timeoutMs: 10_000 })
      const asked = callsMentioning(await ai.getRequests(), ARTICLE_BODY)
      expect(asked.length).toBeGreaterThan(0)
      expect(asked.at(-1)?.temperature).toBe(0.9)
    }
  )

  test(
    'APP-AI-DETERMINISTIC-STRUCTURED-ANSWERS-004: with no AI_MAX_TOKENS, a structured question has 12,288 tokens and a creative answer keeps 4,096',
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin, ai }) => {
      // GIVEN: the same desk, on an instance that sets no limit
      await ai.seedResponse('Refund', 'billing')
      await ai.seedResponse('container terminal', 'A third terminal doubles the night shift.')
      await startServerWithSchema(supportDeskApp)
      await createAuthenticatedAdmin()

      // WHEN: a ticket is filed, another is routed, and an article is written
      await executeQuery('INSERT INTO tickets (subject) VALUES ($1)', [TICKET_SUBJECT])
      const message = 'Refund the double charge on invoice 2210'
      const routed = await request.post('/api/automations/route-ticket/webhook', {
        data: { message },
      })
      expect(routed.status(), await routed.text()).toBe(200)
      await executeQuery('INSERT INTO articles (body) VALUES ($1)', [ARTICLE_BODY])

      // THEN: both structured questions leave room to think, and the summary keeps its own limit
      const limitFor = async (text: string) =>
        callsMentioning(await ai.getRequests(), text).at(-1)?.body.max_completion_tokens
      await expect.poll(() => limitFor(TICKET_SUBJECT), { timeout: 10_000 }).toBe(12_288)
      await expect.poll(() => limitFor(message), { timeout: 10_000 }).toBe(12_288)
      await expect.poll(() => limitFor(ARTICLE_BODY), { timeout: 10_000 }).toBe(4096)
    }
  )

  test(
    'APP-AI-DETERMINISTIC-STRUCTURED-ANSWERS-005: on an openai-compatible server with no AI_MAX_TOKENS, a structured question is asked with 4,096 tokens',
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the same desk on a server the operator chose, whose model may be small
      const server = await startOwnServer()
      try {
        await startServerWithSchema(supportDeskApp, {
          useAi: false,
          env: ownServerEnv(server.baseUrl),
        })
        await createAuthenticatedAdmin()

        // WHEN: a ticket is routed
        const routed = await request.post('/api/automations/route-ticket/webhook', {
          data: { message: 'Refund the double charge on invoice 2210' },
        })

        // THEN: it is, and the server was never asked for a longer answer than a free one
        expect(routed.status(), await routed.text()).toBe(200)
        expect((await routed.json()).output?.category).toBe('billing')
        expect(server.requests()).toHaveLength(1)
        expect(server.requests()[0]?.max_tokens).toBe(4096)
      } finally {
        await server.close()
      }
    }
  )

  // ============================================================================
  // @regression test - ONE workflow covering every criterion above
  // ============================================================================

  test(
    'APP-AI-DETERMINISTIC-STRUCTURED-ANSWERS-REGRESSION: a tuned instance asks structured questions at temperature 0 and creative ones at its own default',
    { tag: ['@regression', '@domain:ai'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin, ai }) => {
      // GIVEN: one boot of the support desk on the tuned instance serves every step
      await ai.seedResponse('Refund', 'billing')
      await ai.seedResponse('container terminal', 'A third terminal doubles the night shift.')
      await startServerWithSchema(supportDeskApp, { env: tunedOperatorEnv })
      await createAuthenticatedAdmin()

      await test.step('APP-AI-DETERMINISTIC-STRUCTURED-ANSWERS-001: an ai-categorize field is asked at temperature 0 with the limit the operator set', async () => {
        await executeQuery('INSERT INTO tickets (subject) VALUES ($1)', [TICKET_SUBJECT])
        await ai.waitForChatRequest({ minCount: 1, timeoutMs: 10_000 })
        const asked = callsMentioning(await ai.getRequests(), TICKET_SUBJECT)
        expect(asked.length).toBeGreaterThan(0)
        for (const call of asked) {
          expect(call.temperature).toBe(0)
          expect(call.body.max_completion_tokens).toBe(2000)
        }
      })

      await test.step('APP-AI-DETERMINISTIC-STRUCTURED-ANSWERS-002: a classify step is asked at temperature 0 with the limit the operator set', async () => {
        const message = 'Refund the double charge on invoice 2210'
        const routed = await request.post('/api/automations/route-ticket/webhook', {
          data: { message },
        })
        expect(routed.status()).toBe(200)
        const asked = callsMentioning(await ai.getRequests(), message)
        expect(asked).toHaveLength(1)
        expect(asked[0]?.temperature).toBe(0)
        expect(asked[0]?.body.max_completion_tokens).toBe(2000)
      })

      await test.step('APP-AI-DETERMINISTIC-STRUCTURED-ANSWERS-003: an ai-summary field is asked at the operator temperature', async () => {
        await executeQuery('INSERT INTO articles (body) VALUES ($1)', [ARTICLE_BODY])
        await expect
          .poll(
            async () => callsMentioning(await ai.getRequests(), ARTICLE_BODY).at(-1)?.temperature,
            { timeout: 10_000 }
          )
          .toBe(0.9)
      })

      // A reboot step: the same desk on an instance that sets no limit.
      await test.step('APP-AI-DETERMINISTIC-STRUCTURED-ANSWERS-004: with no limit set, a structured question has 12,288 tokens and a summary 4,096', async () => {
        await ai.reset()
        await ai.seedResponse('Refund', 'billing')
        await ai.seedResponse('container terminal', 'A third terminal doubles the night shift.')
        await startServerWithSchema(supportDeskApp, { freshDatabase: true })
        await createAuthenticatedAdmin()
        await executeQuery('INSERT INTO tickets (subject) VALUES ($1)', [TICKET_SUBJECT])
        const message = 'Refund the double charge on invoice 2210'
        const routed = await request.post('/api/automations/route-ticket/webhook', {
          data: { message },
        })
        expect(routed.status(), await routed.text()).toBe(200)
        await executeQuery('INSERT INTO articles (body) VALUES ($1)', [ARTICLE_BODY])
        const limitFor = async (text: string) =>
          callsMentioning(await ai.getRequests(), text).at(-1)?.body.max_completion_tokens
        await expect.poll(() => limitFor(TICKET_SUBJECT), { timeout: 10_000 }).toBe(12_288)
        await expect.poll(() => limitFor(message), { timeout: 10_000 }).toBe(12_288)
        await expect.poll(() => limitFor(ARTICLE_BODY), { timeout: 10_000 }).toBe(4096)
      })

      // A reboot step: the same desk on a server the operator chose, with no limit set.
      await test.step('APP-AI-DETERMINISTIC-STRUCTURED-ANSWERS-005: an openai-compatible server is asked with 4,096 tokens', async () => {
        const server = await startOwnServer()
        try {
          await startServerWithSchema(supportDeskApp, {
            useAi: false,
            freshDatabase: true,
            env: ownServerEnv(server.baseUrl),
          })
          await createAuthenticatedAdmin()
          const routed = await request.post('/api/automations/route-ticket/webhook', {
            data: { message: 'Refund the double charge on invoice 2210' },
          })
          expect(routed.status(), await routed.text()).toBe(200)
          expect(server.requests()).toHaveLength(1)
          expect(server.requests()[0]?.max_tokens).toBe(4096)
        } finally {
          await server.close()
        }
      })
    }
  )
})
