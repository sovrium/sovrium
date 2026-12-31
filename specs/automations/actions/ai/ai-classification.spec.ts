/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import { expectStepFailed } from '@/specs/helpers/failed-run-step'
import {
  answerLimitOf,
  startThinkingInsideLimitProvider,
} from '@/specs/helpers/thinking-parts-provider'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for AI Classify Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-AI-CLASSIFY
 *
 * Wire-format contract: `ai:classify` sends the categories list + input to the
 * configured LLM provider and constrains the response to one of the supplied
 * categories. This spec verifies:
 *   - The categories list appears in the prompt body sent to the provider
 *   - `output.category` is exactly one of the configured categories
 *   - Template interpolation works for `{{trigger.data.*}}` in `input`
 *
 * Determinism: the mock provider is seeded to return a specific category so
 * `output.category` assertions are stable.
 */

const CLASSIFY_PATTERN = 'charged twice'
const SEEDED_CATEGORY = 'billing'

/** A support desk that sends each ticket to one of three queues. */
const ticketRouter = {
  name: 'support-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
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
            categories: ['bug', 'question', 'billing'],
          },
        },
        respondWithStepOutput('{{steps.routeTicket}}'),
      ],
    },
  ],
}

/** An instance on Mistral, its key and its address, and every other setting left alone. */
const mistralEnv = (baseUrl: string) => ({
  AI_PROVIDER: 'mistral',
  AI_BASE_URL: baseUrl,
  AI_API_KEY: 'test-mistral-key',
})

/** A ticket router whose classify or extract step still carries `option`. */
const routerWithRetiredOption = (
  operator: 'classify' | 'extract',
  option: 'temperature' | 'maxTokens'
) =>
  ({
    name: 'support-desk',
    automations: [
      {
        name: 'route-ticket',
        trigger: { type: 'webhook', method: 'POST' },
        actions: [
          {
            name: 'routeTicket',
            type: 'ai',
            operator,
            props: {
              input: '{{trigger.data.message}}',
              ...(operator === 'classify'
                ? { categories: ['bug', 'billing'] }
                : { schema: { type: 'object', properties: { order: { type: 'string' } } } }),
              [option]: option === 'temperature' ? 0.2 : 400,
            },
          },
        ],
      },
    ],
  }) as never

/** Each structured step's `temperature` and `maxTokens` is refused at startup, naming the deterministic answer. */
async function expectRetiredSamplingPropsRefused(
  start: (app: never) => Promise<unknown>
): Promise<void> {
  for (const operator of ['classify', 'extract'] as const) {
    for (const option of ['temperature', 'maxTokens'] as const) {
      await expect(
        start(routerWithRetiredOption(operator, option)),
        `${operator} ${option}`
      ).rejects.toThrow(
        new RegExp(`\`${option}\` has been removed from classify and extract steps`)
      )
    }
  }
}

test.describe('US-AUTOMATIONS-ACTIONS-AI-CLASSIFY: AI Classification', () => {
  test(
    'APP-AUTOMATION-ACTION-AI-CLASSIFY-001: AI classify action categorizes input into one of the provided categories',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: A deterministic classification is seeded for billing-related content
      await ai.seedResponse(CLASSIFY_PATTERN, SEEDED_CATEGORY)

      // AND: An automation with an AI classify action that categorizes support tickets
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        env: [{ key: 'MODEL_API_KEY', default: 'model-account-key' }],
        connections: [
          {
            name: 'my-openai',
            type: 'bearer',
            props: { token: '$env.MODEL_API_KEY' },
          },
        ],
        automations: [
          {
            name: 'classify-ticket',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'classifyTicket',
                type: 'ai',
                operator: 'classify',
                props: {
                  prompt: 'Classify this support ticket',
                  input: '{{trigger.data.message}}',
                  categories: ['bug', 'feature-request', 'question', 'billing'],
                  connection: 'my-openai',
                },
              },
              respondWithStepOutput('{{steps.classifyTicket}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A webhook triggers the automation with a billing-related message
      const message = 'I was charged twice on my last invoice, please help'
      const response = await request.post('/api/automations/classify-ticket/webhook', {
        data: { message },
      })

      // THEN: The automation returns the seeded category from the allowed list
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.category).toBe(SEEDED_CATEGORY)
      expect(['bug', 'feature-request', 'question', 'billing']).toContain(body.output?.category)

      // AND: The captured request contains the categories list AND the interpolated input
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      const allContent = (req?.messages ?? []).map((m) => m.content).join('\n')
      expect(allContent).toContain('bug')
      expect(allContent).toContain('feature-request')
      expect(allContent).toContain('question')
      expect(allContent).toContain('billing')
      expect(allContent).toContain(message)
      expect(allContent).not.toContain('{{trigger.data.message}}')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-CLASSIFY-002: a classify step asks the provider with temperature 0 and room for the answer up to AI_MAX_TOKENS, so the same ticket gets the same label',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: a support desk routing each ticket to one of four queues
      await ai.seedResponse('refund', 'billing')
      await startServerWithSchema({
        name: 'support-desk',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'route-ticket',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'routeTicket',
                type: 'ai',
                operator: 'classify',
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
      })
      await createAuthenticatedAdmin()

      // WHEN: the same ticket arrives twice
      const message = 'Please refund the second payment taken for order 4471'
      const first = await request.post('/api/automations/route-ticket/webhook', {
        data: { message },
      })
      const second = await request.post('/api/automations/route-ticket/webhook', {
        data: { message },
      })

      // THEN: both runs answer the same queue
      expect(first.status()).toBe(200)
      expect(second.status()).toBe(200)
      expect((await first.json()).output?.category).toBe('billing')
      expect((await second.json()).output?.category).toBe('billing')

      // AND: each was asked deterministically, with the default limit of an answer
      const asked = (await ai.getRequests()).filter((call) =>
        (call.messages ?? []).some((m) => m.content.includes(message))
      )
      expect(asked).toHaveLength(2)
      for (const call of asked) {
        expect(call.temperature).toBe(0)
        expect(call.body.max_completion_tokens).toBe(12_288)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-CLASSIFY-003: a classify or extract step declaring `temperature` or `maxTokens` is refused at startup, the message saying its answer is deterministic',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a ticket router written for an older release, its structured steps tuning their sampling
      // WHEN: the server starts
      // THEN: each key is refused, the message saying the answer is deterministic
      await expectRetiredSamplingPropsRefused(startServerWithSchema)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-CLASSIFY-004: a classify step answered by a model that thinks first leaves it room for its answer, and returns the category',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a support desk on Mistral's default model, which spends 1,800 tokens
      // thinking inside the limit it is given before it writes the queue
      const mistral = await startThinkingInsideLimitProvider({
        model: 'mistral-large-latest',
        thinkingTokens: 1800,
        answer: 'billing',
      })
      try {
        await startServerWithSchema(ticketRouter, {
          useAi: false,
          env: mistralEnv(mistral.baseUrl),
        })
        await createAuthenticatedAdmin()

        // WHEN: a customer writes about a second payment
        const response = await request.post('/api/automations/route-ticket/webhook', {
          data: { message: 'Please refund the second payment taken for order 4471' },
        })

        // THEN: the ticket goes to billing
        const answered = await response.text()
        expect(response.status(), answered).toBe(200)
        expect((JSON.parse(answered) as { output?: { category?: string } }).output?.category).toBe(
          'billing'
        )

        // AND: the model was asked once, deterministically, with the instance's own limit
        const asked = mistral.requests()
        expect(asked).toHaveLength(1)
        expect(asked[0]).toMatchObject({ temperature: 0 })
        expect(answerLimitOf(asked[0])).toBe(12_288)
      } finally {
        await mistral.close()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-CLASSIFY-005: a classify step whose model uses its whole limit thinking fails naming the limit and AI_MAX_TOKENS',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the same desk, on an instance that lowered its answer limit to 900
      // tokens, whose model needs 1,800 of them before its first word
      const mistral = await startThinkingInsideLimitProvider({
        model: 'mistral-large-latest',
        thinkingTokens: 1800,
        answer: 'billing',
      })
      try {
        await startServerWithSchema(ticketRouter, {
          useAi: false,
          env: { ...mistralEnv(mistral.baseUrl), AI_MAX_TOKENS: '900' },
        })
        await createAuthenticatedAdmin()

        // WHEN: a customer writes about a second payment
        const response = await request.post('/api/automations/route-ticket/webhook', {
          data: { message: 'Please refund the second payment taken for order 4471' },
        })

        // THEN: the run fails on that step, whose error says the limit was reached,
        // how high it was and what raises it
        const error = await expectStepFailed(request, response, 'routeTicket')
        expect(error).toContain('AI_MAX_TOKENS')
        expect(error).toContain('900')
        expect(error).not.toContain('did not match any category')
      } finally {
        await mistral.close()
      }
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-AI-CLASSIFY-REGRESSION: user can complete full AI classify workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      await ai.seedResponse('charged twice', 'billing')

      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        env: [{ key: 'MODEL_API_KEY', default: 'model-account-key' }],
        connections: [
          {
            name: 'my-openai',
            type: 'bearer',
            props: { token: '$env.MODEL_API_KEY' },
          },
        ],
        automations: [
          {
            name: 'classify-ticket',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'classifyTicket',
                type: 'ai',
                operator: 'classify',
                props: {
                  prompt: 'Classify this support ticket',
                  input: '{{trigger.data.message}}',
                  categories: ['bug', 'feature-request', 'question', 'billing'],
                  connection: 'my-openai',
                },
              },
              respondWithStepOutput('{{steps.classifyTicket}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-AI-CLASSIFY-001: categorizes input into one of the provided categories', async () => {
        const response = await request.post('/api/automations/classify-ticket/webhook', {
          data: { message: 'I was charged twice on my last invoice' },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.category).toBe('billing')

        const req = await ai.getLastRequest()
        const allContent = (req?.messages ?? []).map((m) => m.content).join('\n')
        expect(allContent).toContain('charged twice')
        expect(allContent).toContain('billing')
        expect(allContent).not.toContain('{{trigger.data.message}}')
      })

      await test.step('APP-AUTOMATION-ACTION-AI-CLASSIFY-002: a classify step asks the provider with temperature 0 and room for the answer up to AI_MAX_TOKENS, so the same ticket gets the same label', async () => {
        const message = 'I was charged twice for order 4471, please refund one payment'
        const first = await request.post('/api/automations/classify-ticket/webhook', {
          data: { message },
        })
        const second = await request.post('/api/automations/classify-ticket/webhook', {
          data: { message },
        })
        expect((await first.json()).output?.category).toBe('billing')
        expect((await second.json()).output?.category).toBe('billing')

        const asked = (await ai.getRequests()).filter((call) =>
          (call.messages ?? []).some((m) => m.content.includes(message))
        )
        expect(asked).toHaveLength(2)
        for (const call of asked) {
          expect(call.temperature).toBe(0)
          expect(call.body.max_completion_tokens).toBe(12_288)
        }
      })

      await test.step('APP-AUTOMATION-ACTION-AI-CLASSIFY-003: a classify or extract step declaring temperature or maxTokens is refused at startup', async () => {
        await expectRetiredSamplingPropsRefused(startServerWithSchema)
      })

      // Two reboots: a model that thinks inside its limit, then the same one on an
      // instance whose limit is lower than its thinking.
      const mistral = await startThinkingInsideLimitProvider({
        model: 'mistral-large-latest',
        thinkingTokens: 1800,
        answer: 'billing',
      })
      const REFUND = { message: 'Please refund the second payment taken for order 4471' }
      try {
        await test.step('APP-AUTOMATION-ACTION-AI-CLASSIFY-004: a model that thinks first has room for its answer', async () => {
          await startServerWithSchema(ticketRouter, {
            useAi: false,
            freshDatabase: true,
            env: mistralEnv(mistral.baseUrl),
          })
          await createAuthenticatedAdmin()
          const response = await request.post('/api/automations/route-ticket/webhook', {
            data: REFUND,
          })
          expect(response.status(), await response.text()).toBe(200)
          expect((await response.json()).output?.category).toBe('billing')
          expect(mistral.requests()).toHaveLength(1)
          expect(mistral.requests()[0]).toMatchObject({ temperature: 0 })
          expect(answerLimitOf(mistral.requests()[0])).toBe(12_288)
        })

        await test.step('APP-AUTOMATION-ACTION-AI-CLASSIFY-005: a limit used up by thinking fails the step, naming it and AI_MAX_TOKENS', async () => {
          await startServerWithSchema(ticketRouter, {
            useAi: false,
            freshDatabase: true,
            env: { ...mistralEnv(mistral.baseUrl), AI_MAX_TOKENS: '900' },
          })
          await createAuthenticatedAdmin()
          const response = await request.post('/api/automations/route-ticket/webhook', {
            data: REFUND,
          })
          const error = await expectStepFailed(request, response, 'routeTicket')
          expect(error).toContain('AI_MAX_TOKENS')
          expect(error).toContain('900')
          expect(error).not.toContain('did not match any category')
        })
      } finally {
        await mistral.close()
      }
    }
  )
})
