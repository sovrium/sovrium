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
 * E2E Tests for AI Generate Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-AI-GENERATE
 *
 * Wire-format contract: `ai:generate` sends a templated prompt to the configured
 * LLM provider and returns generated text. This spec verifies the OpenAI-compatible
 * happy path:
 *   - Trigger payload interpolates into the prompt via `{{trigger.data.*}}`
 *   - Captured request body contains the interpolated prompt in `messages[].content`
 *   - The action returns `output.text` from the seeded provider response
 *
 * Determinism: every test seeds the mock provider via `ai.seedResponse(pattern, text)`
 * BEFORE triggering the automation, so assertions on `output.text` are stable.
 */

const PROMPT_PATTERN = 'Summarize this article'
const SEEDED_SUMMARY =
  'AI is reshaping enterprise operations through automation and improved customer experience.'

/**
 * A support desk drafting a reply to each incoming message with one `ai`
 * `generate` step, whose props are `props`. Loosely typed on purpose: the
 * refusal specs hand it a key the schema no longer declares.
 */
const draftReplyApp = (props: Readonly<Record<string, unknown>>) =>
  ({
    name: 'support-desk',
    automations: [
      {
        name: 'draft-reply',
        trigger: { type: 'webhook', method: 'POST' },
        actions: [{ name: 'draft', type: 'ai', operator: 'generate', props }],
      },
    ],
  }) as never

/** A desk that drafts replies of at most 60 tokens. */
const shortReplyDesk = {
  name: 'support-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  automations: [
    {
      name: 'draft-reply',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'draft',
          type: 'ai' as const,
          operator: 'generate' as const,
          props: {
            prompt: 'Draft a short reply to: {{trigger.data.message}}',
            maxTokens: 60,
          },
        },
        respondWithStepOutput('{{steps.draft}}'),
      ],
    },
  ],
}

test.describe('US-AUTOMATIONS-ACTIONS-AI-GENERATE: AI Text Generation', () => {
  test(
    'APP-AUTOMATION-ACTION-AI-GENERATE-001: AI generate action sends prompt to LLM provider, on the model the operator sets in AI_MODEL, and returns generated text',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: A deterministic LLM response is seeded for any prompt containing the pattern
      await ai.seedResponse(PROMPT_PATTERN, SEEDED_SUMMARY)

      // AND: An automation with an AI generate action that summarizes articles,
      // on a server whose operator set AI_MODEL=gpt-4o
      await startServerWithSchema(
        {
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
              name: 'summarize-article',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'generateSummary',
                  type: 'ai',
                  operator: 'generate',
                  props: {
                    prompt: 'Summarize this article: {{trigger.data.articleBody}}',
                    connection: 'my-openai',
                  },
                },
                respondWithStepOutput('{{steps.generateSummary}}'),
              ],
            },
          ],
        },
        { env: { AI_MODEL: 'gpt-4o' } }
      )
      await createAuthenticatedAdmin()

      // WHEN: A webhook triggers with an article body
      const articleBody =
        'Artificial intelligence is transforming how businesses operate. Companies are investing heavily in AI to automate processes and enhance customer experiences.'
      const response = await request.post('/api/automations/summarize-article/webhook', {
        data: { articleBody },
      })

      // THEN: The action returns the deterministic seeded text from the LLM
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.text).toBe(SEEDED_SUMMARY)

      // AND: The captured request contains the FULLY INTERPOLATED prompt
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.endpoint).toBe('/v1/chat/completions')
      const userContent = req?.messages?.find((m) => m.role === 'user')?.content ?? ''
      expect(userContent).toContain('Summarize this article:')
      expect(userContent).toContain(articleBody)
      expect(userContent).not.toContain('{{trigger.data.articleBody}}')

      // AND: The model the operator set in AI_MODEL is forwarded to the provider
      expect(req?.body.model).toBe('gpt-4o')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-GENERATE-002: an AI step that names a `model` is refused at startup, the message naming AI_MODEL',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a support desk drafting replies, whose step still names its model
      // WHEN: the server starts
      // THEN: it is refused, saying the key has been removed and that the model
      // is the one the operator sets in AI_MODEL
      await expect(
        startServerWithSchema(
          draftReplyApp({ model: 'gpt-4o', prompt: 'Draft a reply to {{trigger.data.message}}' })
        )
      ).rejects.toThrow(/`model` has been removed from AI step `props`[\s\S]*`AI_MODEL`/)

      // AND: the same automation without the key starts
      await startServerWithSchema(
        draftReplyApp({ prompt: 'Draft a reply to {{trigger.data.message}}' }),
        { freshDatabase: true }
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-GENERATE-003: an AI step that names a `provider` is refused at startup, the message naming AI_PROVIDER',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the same desk, whose step still names a provider label
      // WHEN: the server starts
      // THEN: it is refused, saying the key has been removed and that every
      // AI step uses the provider the operator sets in AI_PROVIDER
      await expect(
        startServerWithSchema(
          draftReplyApp({ provider: 'openai', prompt: 'Draft a reply to {{trigger.data.message}}' })
        )
      ).rejects.toThrow(/`provider` has been removed from AI step `props`[\s\S]*`AI_PROVIDER`/)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-GENERATE-004: a generate step whose model uses up its maxTokens thinking fails naming maxTokens, instead of succeeding with an empty text',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a desk that drafts replies of at most 60 tokens, on a model that
      // spends 1,800 thinking inside the limit it is given
      const mistral = await startThinkingInsideLimitProvider({
        model: 'mistral-large-latest',
        thinkingTokens: 1800,
        answer: 'We have refunded the second payment.',
      })
      try {
        await startServerWithSchema(shortReplyDesk, {
          useAi: false,
          env: {
            AI_PROVIDER: 'mistral',
            AI_BASE_URL: mistral.baseUrl,
            AI_API_KEY: 'test-mistral-key',
          },
        })
        await createAuthenticatedAdmin()

        // WHEN: a customer writes
        const response = await request.post('/api/automations/draft-reply/webhook', {
          data: { message: 'Please refund the second payment taken for order 4471' },
        })

        // THEN: the step fails, saying which limit was reached and what raises it
        const error = await expectStepFailed(request, response, 'draft')
        expect(error).toContain('maxTokens')
        expect(error).toContain('60')

        // AND: the limit the author declared was sent as written
        expect(answerLimitOf(mistral.requests()[0])).toBe(60)
      } finally {
        await mistral.close()
      }
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-AI-GENERATE-REGRESSION: user can complete full AI generate workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      const REGRESSION_SUMMARY = 'AI accelerates business automation in measurable ways.'
      await ai.seedResponse('Summarize', REGRESSION_SUMMARY)

      await startServerWithSchema(
        {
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
              name: 'summarize-article',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'generateSummary',
                  type: 'ai',
                  operator: 'generate',
                  props: {
                    prompt: 'Summarize: {{trigger.data.articleBody}}',
                    connection: 'my-openai',
                  },
                },
                respondWithStepOutput('{{steps.generateSummary}}'),
              ],
            },
          ],
        },
        { env: { AI_MODEL: 'gpt-4o' } }
      )
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-AI-GENERATE-001: sends prompt to LLM on AI_MODEL and returns text', async () => {
        const response = await request.post('/api/automations/summarize-article/webhook', {
          data: { articleBody: 'AI is transforming businesses with automation.' },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.text).toBe(REGRESSION_SUMMARY)

        const req = await ai.getLastRequest()
        expect(req).toBeDefined()
        const userContent = req?.messages?.find((m) => m.role === 'user')?.content ?? ''
        expect(userContent).toContain('AI is transforming businesses with automation.')
        expect(userContent).not.toContain('{{trigger.data.articleBody}}')
        expect(req?.body.model).toBe('gpt-4o')
      })

      await test.step('APP-AUTOMATION-ACTION-AI-GENERATE-002: a step naming a model is refused, naming AI_MODEL', async () => {
        await expect(
          startServerWithSchema(draftReplyApp({ model: 'gpt-4o', prompt: 'Draft a reply' }))
        ).rejects.toThrow(/`model` has been removed from AI step `props`[\s\S]*`AI_MODEL`/)
      })

      await test.step('APP-AUTOMATION-ACTION-AI-GENERATE-003: a step naming a provider is refused, naming AI_PROVIDER', async () => {
        await expect(
          startServerWithSchema(draftReplyApp({ provider: 'openai', prompt: 'Draft a reply' }))
        ).rejects.toThrow(/`provider` has been removed from AI step `props`[\s\S]*`AI_PROVIDER`/)
      })

      // A reboot step: a model that thinks past the limit the step declares.
      await test.step('APP-AUTOMATION-ACTION-AI-GENERATE-004: a maxTokens used up by thinking fails the step, naming it, instead of an empty text', async () => {
        const mistral = await startThinkingInsideLimitProvider({
          model: 'mistral-large-latest',
          thinkingTokens: 1800,
          answer: 'We have refunded the second payment.',
        })
        try {
          await startServerWithSchema(shortReplyDesk, {
            useAi: false,
            freshDatabase: true,
            env: {
              AI_PROVIDER: 'mistral',
              AI_BASE_URL: mistral.baseUrl,
              AI_API_KEY: 'test-mistral-key',
            },
          })
          await createAuthenticatedAdmin()
          const response = await request.post('/api/automations/draft-reply/webhook', {
            data: { message: 'Please refund the second payment taken for order 4471' },
          })
          const error = await expectStepFailed(request, response, 'draft')
          expect(error).toContain('maxTokens')
          expect(error).toContain('60')
          expect(answerLimitOf(mistral.requests()[0])).toBe(60)
        } finally {
          await mistral.close()
        }
      })
    }
  )
})
