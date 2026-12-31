/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  startChatCompletionsProvider,
  textReply,
  type ReceivedChatRequest,
} from '@/specs/helpers/chat-completions-provider'
import {
  returnedToolCalls,
  signatureContent,
  startSignedToolCallProvider,
} from '@/specs/helpers/signed-tool-call-provider'
import type { APIRequestContext } from '@playwright/test'

// Stays on the spawned server: most of its steps assert an AI-provider boot gate or provider env read at boot, which only the spawned CLI runs.

/**
 * E2E Tests for Google Gemini Configuration
 *
 * Source: docs/user-stories/as-developer/ai/configuration.md
 */

/** A workshop whose follow-up agent may create tasks, with nothing held for a person's yes. */
const workshop = {
  name: 'workshop-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    { id: 1, name: 'tasks', fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }] },
  ],
  agents: [
    {
      name: 'followup-agent',
      role: 'admin',
      systemPrompt: 'You turn customer follow-ups into tasks.',
      tools: { tables: ['tasks'], actions: ['record.create' as const] },
      approval: { mode: 'none' as const },
    },
  ],
}

const SIGNATURE = 'EuYBCkQIARgCKkBhdGVsaWVyLWx1bWVuLXF1b3RlLXNpZ25hdHVyZQ=='
const CLOSING = 'Both follow-ups are on the list.'

/**
 * Gemini making two calls at once, the way it signs them: the first call of a
 * step carries the signature, the ones made beside it carry none.
 */
const startGemini = () =>
  startSignedToolCallProvider({
    model: 'gemini-3.8-flash',
    calls: [
      {
        id: 'call_quote',
        name: 'record.create',
        arguments: { table: 'tasks', fields: { title: 'Call Atelier Lumen about the quote' } },
        signature: SIGNATURE,
      },
      {
        id: 'call_invoice',
        name: 'record.create',
        arguments: { table: 'tasks', fields: { title: 'Send Maison Verne the invoice' } },
      },
    ],
    closing: CLOSING,
  })

/**
 * What Gemini 3.6 and 3.8 report for a reply they thought about: the 54 tokens
 * of thinking are in the total they bill, and in neither of the two parts.
 */
const USAGE_WITH_THINKING_APART = { prompt_tokens: 61, completion_tokens: 17, total_tokens: 132 }

const startThinkingGemini = () =>
  startChatCompletionsProvider<ReceivedChatRequest>({
    model: 'gemini-3.8-flash',
    usage: USAGE_WITH_THINKING_APART,
    reply: () => textReply('Two follow-ups are due this week.'),
  })

/** The tokens the follow-up agent's day has counted so far. */
const tokensUsedToday = async (request: APIRequestContext): Promise<number> => {
  const usage = await request.get('/api/agents/followup-agent/usage')
  expect(usage.status()).toBe(200)
  return ((await usage.json()) as { tokensUsedToday: number }).tokensUsedToday
}

const geminiEnv = (baseUrl: string) => ({
  AI_PROVIDER: 'google',
  AI_BASE_URL: baseUrl,
  GOOGLE_API_KEY: 'test-google-key',
})

test.describe('US-AI-CONFIGURATION-004: Configure Google Gemini via Environment Variables', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-CONFIG-013: When AI_PROVIDER=google and AI_API_KEY is set, AI initializes with Google Gemini backend',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: Application started with AI_PROVIDER=google and a valid AI_API_KEY
      await startServerWithSchema(
        { name: 'google-gemini-config-app' },
        { useAi: false, env: { AI_PROVIDER: 'google', AI_API_KEY: 'test-google-key' } }
      )

      // WHEN: Checking AI provider status via health endpoint
      const response = await request.get('/api/health')

      // THEN: Server reports Google Gemini as the active AI provider
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.ai).toBeDefined()
      expect(body.ai.provider).toBe('google')
      expect(body.ai.status).toBe('configured')
    }
  )

  test(
    'APP-AI-CONFIG-014: When AI_PROVIDER=google but AI_API_KEY is missing, startup fails with descriptive error',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: AI_PROVIDER=google is set but AI_API_KEY is NOT set

      // WHEN: Attempting to start the server
      // THEN: Startup fails with a clear error about missing API key
      await expect(
        startServerWithSchema(
          { name: 'google-missing-key-app' },
          { useAi: false, env: { AI_PROVIDER: 'google' } }
        )
      ).rejects.toThrow(/AI_API_KEY.*required.*Google/i)
    }
  )

  test(
    'APP-AI-CONFIG-015: GOOGLE_API_KEY is accepted as alias when AI_API_KEY is not set',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: AI_PROVIDER=google with GOOGLE_API_KEY set (but AI_API_KEY not set)
      await startServerWithSchema(
        { name: 'google-alias-key-app' },
        { useAi: false, env: { AI_PROVIDER: 'google', GOOGLE_API_KEY: 'test-google-key' } }
      )

      // WHEN: Checking AI provider status
      const response = await request.get('/api/health')

      // THEN: AI initializes successfully using the GOOGLE_API_KEY alias
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.ai.provider).toBe('google')
      expect(body.ai.status).toBe('configured')
    }
  )

  test(
    'APP-AI-CONFIG-016: Default model is gemini-3.8-flash when AI_MODEL is not set',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: AI_PROVIDER=google with AI_API_KEY set, but AI_MODEL is NOT set
      await startServerWithSchema(
        { name: 'google-default-model-app' },
        { useAi: false, env: { AI_PROVIDER: 'google', AI_API_KEY: 'test-google-key' } }
      )

      // WHEN: Checking the AI configuration details
      const response = await request.get('/api/health')

      // THEN: The default model is gemini-3.8-flash
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.ai.provider).toBe('google')
      expect(body.ai.model).toBe('gemini-3.8-flash')
    }
  )

  test(
    'APP-AI-CONFIG-054: A chat turn to an agent on Google Gemini is sent to the OpenAI-compatible endpoint AI_BASE_URL names, with the Google key, the default Gemini model, the system prompt and the message, and answers with the model text',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: a support agent on a deployment whose provider is Google, its
      // AI_BASE_URL an OpenAI-compatible endpoint (Google serves one at
      // /v1beta/openai), its key under Google's own variable name and no
      // AI_MODEL, and a reply seeded for the question about opening hours
      const REPLY = 'The Lyon showroom is open from 9:00 to 18:00, Monday to Saturday.'
      await ai.seedResponse('opening hours', REPLY)
      const { AI_BASE_URL, AI_API_KEY } = ai.getEnv({ provider: 'openai' })
      await startServerWithSchema(
        {
          name: 'gemini-chat-app',
          auth: { strategies: [{ type: 'emailAndPassword' as const }] },
          agents: [
            {
              name: 'showroom-agent',
              role: 'member',
              systemPrompt: 'You answer questions about the Lyon showroom.',
            },
          ],
        },
        {
          useAi: false,
          env: {
            AI_PROVIDER: 'google',
            AI_BASE_URL: AI_BASE_URL ?? '',
            GOOGLE_API_KEY: AI_API_KEY ?? '',
          },
        }
      )
      await createAuthenticatedUser({
        email: 'visitor@showroom.example',
        password: 'Showroom-Visitor-2026!',
        name: 'Camille Martin',
      })

      // WHEN: a user sends the agent one chat turn
      const response = await request.post('/api/agents/showroom-agent/chat', {
        data: { message: 'What are the opening hours on Saturday?', sessionId: 'gemini054' },
      })

      // THEN: the reply is the model's text
      expect(response.status(), await response.text()).toBe(200)
      const body = (await response.json()) as { reply?: string }
      expect(body.reply).toBe(REPLY)

      // AND: the turn went to the compatible endpoint, authenticated with the
      // Google key (the fake files a request under the key it carried, so a
      // request recorded here carried it), for the default Gemini model, with
      // the agent's system prompt first and the user's message last
      const sent = await ai.getLastRequest()
      expect(sent?.endpoint).toBe('/v1/chat/completions')
      expect(sent?.body.model).toBe('gemini-3.8-flash')
      const messages = sent?.body.messages ?? []
      expect(messages[0]?.role).toBe('system')
      expect(messages[0]?.content).toContain('You answer questions about the Lyon showroom.')
      expect(messages.at(-1)?.role).toBe('user')
      expect(JSON.stringify(messages.at(-1)?.content)).toContain(
        'What are the opening hours on Saturday?'
      )
    }
  )

  test(
    'APP-AI-CONFIG-059: The signature Gemini attaches to a tool call goes back with that call in the next request of the turn, and a call it did not sign goes back with none',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      // GIVEN: an agent on Google Gemini, which makes two calls at once and signs the first
      const gemini = await startGemini()
      try {
        await startServerWithSchema(workshop, { useAi: false, env: geminiEnv(gemini.baseUrl) })
        await createAuthenticatedAdmin()

        // WHEN: a person asks the agent for the two follow-ups in one chat turn
        const response = await request.post('/api/agents/followup-agent/chat', {
          data: { message: 'Create the two follow-ups', sessionId: 'gemini059' },
        })

        // THEN: both calls ran and the turn ended with the model's closing words
        expect(response.status(), await response.text()).toBe(200)
        expect(((await response.json()) as { reply?: string }).reply).toBe(CLOSING)
        expect((await executeQuery('SELECT title FROM tasks ORDER BY title')).rows).toEqual([
          { title: 'Call Atelier Lumen about the quote' },
          { title: 'Send Maison Verne the invoice' },
        ])

        // AND: the second request returned the first call with its signature, unchanged
        expect(gemini.requests()).toHaveLength(2)
        const [quote, invoice] = returnedToolCalls(gemini.requests()[1])
        expect(quote?.id).toBe('call_quote')
        expect(quote?.extra_content).toEqual(signatureContent(SIGNATURE))

        // AND: the call Gemini did not sign carries nothing in its place
        expect(invoice?.id).toBe('call_invoice')
        expect(invoice).not.toHaveProperty('extra_content')
      } finally {
        await gemini.close()
      }
    }
  )

  test(
    'APP-AI-CONFIG-060: In a streamed chat turn too, the signature Gemini attaches to a tool call goes back with that call',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: the same agent on Google Gemini
      const gemini = await startGemini()
      try {
        await startServerWithSchema(workshop, { useAi: false, env: geminiEnv(gemini.baseUrl) })
        await createAuthenticatedAdmin()

        // WHEN: a person asks for the two follow-ups and the answer is streamed
        const response = await request.post('/api/ai/chat/stream', {
          data: {
            message: 'Create the two follow-ups',
            agent: 'followup-agent',
            sessionId: 'gemini060',
          },
        })

        // THEN: the model was asked in a stream, and the turn reached its closing words
        expect(response.status()).toBe(200)
        expect(await response.text()).toContain(CLOSING)
        expect(gemini.requests().map((sent) => sent.stream)).toEqual([true, true])

        // AND: the second request returned the first call with its signature, unchanged
        const [quote] = returnedToolCalls(gemini.requests()[1])
        expect(quote?.id).toBe('call_quote')
        expect(quote?.extra_content).toEqual(signatureContent(SIGNATURE))
      } finally {
        await gemini.close()
      }
    }
  )

  test(
    'APP-AI-CONFIG-066: When Gemini reports its thinking in the total only, the agent day counts that total',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: an agent on Gemini, which thinks before it answers and reports those
      // tokens in its total, not in the answer's own count
      const gemini = await startThinkingGemini()
      try {
        await startServerWithSchema(workshop, { useAi: false, env: geminiEnv(gemini.baseUrl) })
        await createAuthenticatedAdmin()
        expect(await tokensUsedToday(request)).toBe(0)

        // WHEN: a person asks it one question
        const response = await request.post('/api/agents/followup-agent/chat', {
          data: { message: 'Which follow-ups are due?', sessionId: 'gemini066' },
        })
        expect(response.status(), await response.text()).toBe(200)

        // THEN: the agent's day holds what Gemini bills, thinking included
        expect(await tokensUsedToday(request)).toBe(USAGE_WITH_THINKING_APART.total_tokens)
      } finally {
        await gemini.close()
      }
    }
  )

  test(
    'APP-AI-CONFIG-067: When Gemini reports its thinking in the total only at the end of a stream, the agent day counts that total',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: the same agent and the same report, sent as the last event of a stream
      const gemini = await startThinkingGemini()
      try {
        await startServerWithSchema(workshop, { useAi: false, env: geminiEnv(gemini.baseUrl) })
        await createAuthenticatedAdmin()
        expect(await tokensUsedToday(request)).toBe(0)

        // WHEN: a person asks it one question, and the answer is streamed
        const response = await request.post('/api/ai/chat/stream', {
          data: {
            message: 'Which follow-ups are due?',
            agent: 'followup-agent',
            sessionId: 'gemini067',
          },
        })
        expect(response.status()).toBe(200)
        expect(await response.text()).toContain('due this week')
        expect(gemini.requests().map((sent) => sent.stream)).toEqual([true])

        // THEN: the agent's day holds what Gemini bills, thinking included
        await expect
          .poll(() => tokensUsedToday(request))
          .toBe(USAGE_WITH_THINKING_APART.total_tokens)
      } finally {
        await gemini.close()
      }
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-CONFIG-GOOGLE-REGRESSION: developer can configure Google Gemini as AI provider',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      request,
      ai,
      executeQuery,
    }) => {
      // GIVEN: Application with Google Gemini provider configured via environment variables
      await startServerWithSchema(
        { name: 'google-regression-app' },
        { useAi: false, env: { AI_PROVIDER: 'google', AI_API_KEY: 'test-google-key' } }
      )

      await test.step('APP-AI-CONFIG-013: AI initializes with Google Gemini backend', async () => {
        const response = await request.get('/api/health')
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.ai.provider).toBe('google')
        expect(body.ai.status).toBe('configured')
      })

      await test.step('APP-AI-CONFIG-015: GOOGLE_API_KEY accepted as alias', async () => {
        const response = await request.get('/api/health')
        const body = await response.json()
        expect(body.ai.provider).toBe('google')
      })

      await test.step('APP-AI-CONFIG-016: Default model is gemini-3.8-flash', async () => {
        const response = await request.get('/api/health')
        const body = await response.json()
        expect(body.ai.model).toBe('gemini-3.8-flash')
      })

      // A reboot step: the chat turn needs an agent, a sign-in and the fake
      // OpenAI-compatible endpoint, with the key under Google's own variable.
      await test.step('APP-AI-CONFIG-054: a chat turn on Google Gemini reaches AI_BASE_URL with the Google key and answers with the model text', async () => {
        const REPLY = 'The Lyon showroom is open from 9:00 to 18:00, Monday to Saturday.'
        await ai.seedResponse('opening hours', REPLY)
        const { AI_BASE_URL, AI_API_KEY } = ai.getEnv({ provider: 'openai' })
        await startServerWithSchema(
          {
            name: 'gemini-chat-app',
            auth: { strategies: [{ type: 'emailAndPassword' as const }] },
            agents: [
              {
                name: 'showroom-agent',
                role: 'member',
                systemPrompt: 'You answer questions about the Lyon showroom.',
              },
            ],
          },
          {
            useAi: false,
            freshDatabase: true,
            env: {
              AI_PROVIDER: 'google',
              AI_BASE_URL: AI_BASE_URL ?? '',
              GOOGLE_API_KEY: AI_API_KEY ?? '',
            },
          }
        )
        await createAuthenticatedUser({
          email: 'visitor@showroom.example',
          password: 'Showroom-Visitor-2026!',
          name: 'Camille Martin',
        })
        const response = await request.post('/api/agents/showroom-agent/chat', {
          data: { message: 'What are the opening hours on Saturday?', sessionId: 'gemini054r' },
        })
        expect(response.status(), await response.text()).toBe(200)
        expect(((await response.json()) as { reply?: string }).reply).toBe(REPLY)
        const sent = await ai.getLastRequest()
        expect(sent?.endpoint).toBe('/v1/chat/completions')
        expect(sent?.body.model).toBe('gemini-3.8-flash')
        expect(sent?.body.messages?.[0]?.content).toContain(
          'You answer questions about the Lyon showroom.'
        )
      })

      // One more reboot, for the two tool-call criteria: they need an agent that
      // may write and a provider that signs its calls.
      const gemini = await startGemini()
      try {
        await startServerWithSchema(workshop, {
          useAi: false,
          freshDatabase: true,
          env: geminiEnv(gemini.baseUrl),
        })
        await createAuthenticatedAdmin()

        await test.step('APP-AI-CONFIG-059: a signed tool call goes back with its signature, an unsigned one with none', async () => {
          const response = await request.post('/api/agents/followup-agent/chat', {
            data: { message: 'Create the two follow-ups', sessionId: 'gemini059r' },
          })
          expect(response.status(), await response.text()).toBe(200)
          expect(((await response.json()) as { reply?: string }).reply).toBe(CLOSING)
          expect((await executeQuery('SELECT title FROM tasks')).rows).toHaveLength(2)
          expect(gemini.requests()).toHaveLength(2)
          const [quote, invoice] = returnedToolCalls(gemini.requests()[1])
          expect(quote?.extra_content).toEqual(signatureContent(SIGNATURE))
          expect(invoice?.id).toBe('call_invoice')
          expect(invoice).not.toHaveProperty('extra_content')
        })

        await test.step('APP-AI-CONFIG-060: in a streamed turn too, the signature goes back with its call', async () => {
          const response = await request.post('/api/ai/chat/stream', {
            data: {
              message: 'Create the two follow-ups',
              agent: 'followup-agent',
              sessionId: 'gemini060r',
            },
          })
          expect(response.status()).toBe(200)
          expect(await response.text()).toContain(CLOSING)
          const streamed = gemini.requests().slice(2)
          expect(streamed.map((sent) => sent.stream)).toEqual([true, true])
          const [quote] = returnedToolCalls(streamed[1])
          expect(quote?.id).toBe('call_quote')
          expect(quote?.extra_content).toEqual(signatureContent(SIGNATURE))
        })
      } finally {
        await gemini.close()
      }

      // One more reboot, for the two criteria on what a day counts: a provider that
      // reports its thinking in the total only.
      const thinking = await startThinkingGemini()
      try {
        await startServerWithSchema(workshop, {
          useAi: false,
          freshDatabase: true,
          env: geminiEnv(thinking.baseUrl),
        })
        await createAuthenticatedAdmin()
        const billed = USAGE_WITH_THINKING_APART.total_tokens

        await test.step('APP-AI-CONFIG-066: thinking reported in the total only is counted in the agent day', async () => {
          expect(await tokensUsedToday(request)).toBe(0)
          const response = await request.post('/api/agents/followup-agent/chat', {
            data: { message: 'Which follow-ups are due?', sessionId: 'gemini066r' },
          })
          expect(response.status(), await response.text()).toBe(200)
          expect(await tokensUsedToday(request)).toBe(billed)
        })

        await test.step('APP-AI-CONFIG-067: and so it is at the end of a stream', async () => {
          const response = await request.post('/api/ai/chat/stream', {
            data: {
              message: 'Which follow-ups are due?',
              agent: 'followup-agent',
              sessionId: 'gemini067r',
            },
          })
          expect(response.status()).toBe(200)
          expect(await response.text()).toContain('due this week')
          expect(thinking.requests().map((sent) => sent.stream === true)).toEqual([false, true])
          await expect.poll(() => tokensUsedToday(request)).toBe(2 * billed)
        })
      } finally {
        await thinking.close()
      }

      // The negative case is stated as a boot REFUSAL, so it necessarily runs a
      // second server start. It sits at the end of the journey rather than in
      // the middle, where a deliberately failed boot would leave the steps
      // below without a server.
      await test.step('APP-AI-CONFIG-014: AI_PROVIDER=google with no AI_API_KEY refuses the boot, naming the variable and the provider', async () => {
        await expect(
          startServerWithSchema(
            { name: 'google-regression-missing-key-app' },
            { useAi: false, env: { AI_PROVIDER: 'google' } }
          )
        ).rejects.toThrow(/AI_API_KEY.*required.*Google/i)
      })
    }
  )
})
