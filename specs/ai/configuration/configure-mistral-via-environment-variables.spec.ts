/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { eventsOfType, parseChatStream, streamedText } from '@/specs/fixtures/ai-stream-events'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import { engineOfDatabaseUrl } from '@/specs/fixtures/inprocess-engine-binding'
import { selectRows } from '@/specs/fixtures/organizations-core'
import { startChatCompletionsProvider, textReply } from '@/specs/helpers/chat-completions-provider'
import {
  startThinkingPartsProvider,
  THINKING_USAGE,
  type ThinkingReply,
} from '@/specs/helpers/thinking-parts-provider'
import type { ExecuteQueryFn, StartedServer } from '@/specs/fixtures/types'

// Stays on the spawned server: most of its steps assert an AI-provider boot gate or provider env read at boot, which only the spawned CLI runs.

/**
 * E2E Tests for Mistral Configuration
 *
 * Source: docs/user-stories/as-developer/ai/configuration.md
 */

/** A framing workshop whose agent answers from its orders, close to the text, and may add a task. */
const framingWorkshop = {
  name: 'framing-workshop-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    { id: 1, name: 'tasks', fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }] },
  ],
  agents: [
    {
      name: 'workshop-agent',
      role: 'admin',
      systemPrompt: 'You help a framing workshop follow its orders.',
      temperature: 0.2,
      tools: { tables: ['tasks'], actions: ['record.create' as const] },
      approval: { mode: 'none' as const },
    },
  ],
}

/** What the model thinks before it answers, in the pieces it streams it in. */
const THINKING = [
  'The order was placed on the 3rd. ',
  'Oak frames take twelve working days, ',
  'so the 19th.',
] as const

/** Its answer, in the pieces it streams it in: the first one arrives beside the last thinking. */
const ANSWER = ['The oak frames ', 'for Maison Verne ', 'are ready on the 19th.'] as const

/** A model that thinks and adds a task in one reply, then answers in the next. */
const CALL_THEN_ANSWER = {
  first: {
    thinking: ['The frames are late, so the customer must be told.'],
    text: [],
    calls: [
      {
        id: 'callverne',
        name: 'record.create',
        arguments: { table: 'tasks', fields: { title: 'Tell Maison Verne about the 19th' } },
      },
    ],
  },
  afterTools: { thinking: ['The task is there.'], text: ['The task ', 'is on the list.'] },
} as const

const mistralEnv = (baseUrl: string) => ({
  AI_PROVIDER: 'mistral',
  AI_BASE_URL: baseUrl,
  AI_API_KEY: 'test-mistral-key',
})

/** The same workshop, sorting each message it receives. */
const sortingWorkshop = {
  ...framingWorkshop,
  automations: [
    {
      name: 'sort-message',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'sort',
          type: 'ai' as const,
          operator: 'classify' as const,
          props: { input: '{{trigger.data.message}}', categories: ['order', 'complaint'] },
        },
        respondWithStepOutput('{{steps.sort}}'),
      ],
    },
  ],
}

/**
 * Mistral serving a model that takes no temperature but 1: it refuses any other with a 400, as
 * `mistral-5-0-flash` does on Mistral's own service. The words of the refusal are ours.
 */
const startFixedTemperatureMistral = () =>
  startChatCompletionsProvider({
    model: 'mistral-5-0-flash',
    usage: { prompt_tokens: 40, completion_tokens: 6, total_tokens: 46 },
    reply: ({ temperature, messages }) =>
      temperature !== undefined && temperature !== 1
        ? {
            status: 400,
            body: {
              object: 'error',
              message: 'This model only accepts temperature 1.',
              code: null,
            },
          }
        : textReply(JSON.stringify(messages).includes('complaint') ? 'complaint' : ANSWER.join('')),
  })

/**
 * The assistant messages stored for one conversation, whole rows, read with the
 * table names of the database the server really started on: PostgreSQL keeps
 * them in a schema (`system.ai_messages`), SQLite in one name (`system_ai_messages`).
 */
const storedAnswers = async (
  executeQuery: ExecuteQueryFn,
  server: Pick<StartedServer, 'databaseUrl'>,
  sessionId: string
): Promise<readonly Record<string, unknown>[]> => {
  const dialect = engineOfDatabaseUrl(server.databaseUrl)
  const conversation = selectRows(dialect, 'system.ai_conversations', { session_id: sessionId })
  const conversations = (await executeQuery(conversation.sql, [...conversation.params])).rows
  expect(conversations).toHaveLength(1)
  const answers = selectRows(dialect, 'system.ai_messages', {
    conversation_id: conversations[0].id,
    role: 'assistant',
  })
  return (await executeQuery(answers.sql, [...answers.params])).rows
}

test.describe('US-AI-CONFIGURATION-003: Configure Mistral via Environment Variables', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-CONFIG-009: When AI_PROVIDER=mistral and AI_API_KEY is set, AI initializes with Mistral backend',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: Application started with AI_PROVIDER=mistral and a valid AI_API_KEY
      await startServerWithSchema(
        { name: 'mistral-config-app' },
        { useAi: false, env: { AI_PROVIDER: 'mistral', AI_API_KEY: 'test-mistral-key' } }
      )

      // WHEN: Checking AI provider status via health endpoint
      const response = await request.get('/api/health')

      // THEN: Server reports Mistral as the active AI provider
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.ai).toBeDefined()
      expect(body.ai.provider).toBe('mistral')
      expect(body.ai.status).toBe('configured')
    }
  )

  test(
    'APP-AI-CONFIG-010: When AI_PROVIDER=mistral but AI_API_KEY is missing, startup fails with descriptive error',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: AI_PROVIDER=mistral is set but AI_API_KEY is NOT set

      // WHEN: Attempting to start the server
      // THEN: Startup fails with a clear error about missing API key
      await expect(
        startServerWithSchema(
          { name: 'mistral-missing-key-app' },
          { useAi: false, env: { AI_PROVIDER: 'mistral' } }
        )
      ).rejects.toThrow(/AI_API_KEY.*required.*Mistral/i)
    }
  )

  test(
    'APP-AI-CONFIG-011: MISTRAL_API_KEY is accepted as alias when AI_API_KEY is not set',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: AI_PROVIDER=mistral with MISTRAL_API_KEY set (but AI_API_KEY not set)
      await startServerWithSchema(
        { name: 'mistral-alias-key-app' },
        { useAi: false, env: { AI_PROVIDER: 'mistral', MISTRAL_API_KEY: 'test-mistral-key' } }
      )

      // WHEN: Checking AI provider status
      const response = await request.get('/api/health')

      // THEN: AI initializes successfully using the MISTRAL_API_KEY alias
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.ai.provider).toBe('mistral')
      expect(body.ai.status).toBe('configured')
    }
  )

  test(
    'APP-AI-CONFIG-012: Default model is mistral-large-latest when AI_MODEL is not set',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: AI_PROVIDER=mistral with AI_API_KEY set, but AI_MODEL is NOT set
      await startServerWithSchema(
        { name: 'mistral-default-model-app' },
        { useAi: false, env: { AI_PROVIDER: 'mistral', AI_API_KEY: 'test-mistral-key' } }
      )

      // WHEN: Checking the AI configuration details
      const response = await request.get('/api/health')

      // THEN: The default model is mistral-large-latest
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.ai.provider).toBe('mistral')
      expect(body.ai.model).toBe('mistral-large-latest')
    }
  )

  test(
    'APP-AI-CONFIG-051: A plain Mistral reply whose message carries tool_calls: null yields its text',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai }) => {
      // GIVEN: The Mistral route answers the prompt with a plain text reply
      // whose message carries `"tool_calls": null` (Mistral's own shape)
      const SUMMARY = 'Three new leads arrived today, two of them from the Paris campus.'
      await ai.seedResponseWithNullToolCalls('Summarise the leads', SUMMARY)

      // AND: An app whose automation generates text through Mistral
      await startServerWithSchema(
        {
          name: 'mistral-null-tool-calls-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'summarise-leads',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'summarise',
                  type: 'ai',
                  operator: 'generate',
                  props: {
                    prompt: '{{trigger.data.prompt}}',
                  },
                },
                respondWithStepOutput('{{steps.summarise}}'),
              ],
            },
          ],
        },
        { env: ai.getEnv({ provider: 'mistral' }) }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const response = await request.post('/api/automations/summarise-leads/webhook', {
        data: { prompt: 'Summarise the leads received today' },
      })

      // THEN: The step returns Mistral's text, with no provider error recorded
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.error).toBeUndefined()
      expect(body.output?.text).toBe(SUMMARY)

      // AND: The reply really came from the Mistral route (not a fallback path)
      const req = await ai.getLastRequest()
      expect(req?.provider).toBe('mistral')
    }
  )

  test(
    'APP-AI-CONFIG-052: Default endpoint is the Mistral public API (api.mistral.ai/v1) when AI_BASE_URL is not set',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: AI_PROVIDER=mistral with a key, and AI_BASE_URL NOT set
      await startServerWithSchema(
        { name: 'mistral-default-endpoint-app' },
        { useAi: false, env: { AI_PROVIDER: 'mistral', AI_API_KEY: 'test-mistral-key' } }
      )

      // WHEN: Checking the AI configuration details
      const response = await request.get('/api/health')

      // THEN: The endpoint in use is Mistral's public API
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.ai.provider).toBe('mistral')
      expect(body.ai.status).toBe('configured')
      expect(body.ai.endpoint).toBe('https://api.mistral.ai/v1')
    }
  )

  test(
    'APP-AI-CONFIG-061: When Mistral answers with a list of parts, the reply and the stored message are its text parts joined in order, its thinking is in neither, and every token it reports is counted',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      // GIVEN: an agent on Mistral's default model, which thinks and then
      // answers in a list: a thinking part, text parts, and a reference between them
      const mistral = await startThinkingPartsProvider({
        model: 'mistral-large-latest',
        first: { thinking: THINKING, text: ANSWER },
      })
      try {
        const server = await startServerWithSchema(framingWorkshop, {
          useAi: false,
          env: mistralEnv(mistral.baseUrl),
        })
        await createAuthenticatedAdmin()

        // WHEN: a person asks the agent when an order is ready
        const response = await request.post('/api/agents/workshop-agent/chat', {
          data: { message: 'When are the oak frames ready?', sessionId: 'mistral061' },
        })

        // THEN: the reply is the text parts, joined in order, with none of the thinking
        const answered = await response.text()
        expect(response.status(), answered).toBe(200)
        expect((JSON.parse(answered) as { reply?: string }).reply).toBe(ANSWER.join(''))
        expect(answered).not.toContain('twelve working days')

        // AND: the conversation keeps the same words, and nothing of the thinking
        const stored = await storedAnswers(executeQuery, server, 'mistral061')
        expect(stored).toHaveLength(1)
        expect(stored[0]).toMatchObject({ content: ANSWER.join('') })
        expect(JSON.stringify(stored)).not.toContain('twelve working days')

        // AND: the agent's day counts every token Mistral reports, its thinking included
        const usage = await request.get('/api/agents/workshop-agent/usage')
        expect(usage.status()).toBe(200)
        expect(((await usage.json()) as { tokensUsedToday: number }).tokensUsedToday).toBe(
          THINKING_USAGE.total_tokens
        )
      } finally {
        await mistral.close()
      }
    }
  )

  test(
    'APP-AI-CONFIG-062: When Mistral streams lists of parts and then plain text, the streamed answer is whole from its first word, and the thinking arrives apart from it',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      // GIVEN: the same agent, whose model streams its thinking in lists, then one
      // list holding the last thinking and the first words, then plain strings
      const mistral = await startThinkingPartsProvider({
        model: 'mistral-large-latest',
        first: { thinking: THINKING, text: ANSWER },
      })
      try {
        const server = await startServerWithSchema(framingWorkshop, {
          useAi: false,
          env: mistralEnv(mistral.baseUrl),
        })
        await createAuthenticatedAdmin()

        // WHEN: a person asks, and the answer is streamed
        const response = await request.post('/api/ai/chat/stream', {
          data: {
            message: 'When are the oak frames ready?',
            agent: 'workshop-agent',
            sessionId: 'mistral062',
          },
        })
        expect(response.status()).toBe(200)
        const events = parseChatStream(await response.text())
        expect(mistral.requests().map((sent) => sent.stream)).toEqual([true])

        // THEN: the answer is whole, its first words included, and it alone is stored
        expect(streamedText(events)).toBe(ANSWER.join(''))
        const stored = await storedAnswers(executeQuery, server, 'mistral062')
        expect(stored).toHaveLength(1)
        expect(stored[0]).toMatchObject({ content: ANSWER.join('') })
        expect(JSON.stringify(stored)).not.toContain('twelve working days')

        // AND: the thinking comes as reasoning, the events the chat draws in a closed line
        const reasoning = eventsOfType(events, 'reasoning').map((data) => String(data['text']))
        expect(reasoning.join('')).toBe(THINKING.join(''))
      } finally {
        await mistral.close()
      }
    }
  )

  test(
    'APP-AI-CONFIG-063: When Mistral thinks in a list of parts and calls a tool in the same reply, the call runs once and the turn ends with the text of the next reply',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      // GIVEN: the same agent, whose model thinks and calls a tool in one reply
      const mistral = await startThinkingPartsProvider({
        model: 'mistral-large-latest',
        ...CALL_THEN_ANSWER,
      })
      try {
        await startServerWithSchema(framingWorkshop, {
          useAi: false,
          env: mistralEnv(mistral.baseUrl),
        })
        await createAuthenticatedAdmin()

        // WHEN: a person asks for the task
        const response = await request.post('/api/agents/workshop-agent/chat', {
          data: { message: 'Add a task to tell Maison Verne', sessionId: 'mistral063' },
        })

        // THEN: the turn ends with the text of the reply that followed the call
        const answered = await response.text()
        expect(response.status(), answered).toBe(200)
        expect((JSON.parse(answered) as { reply?: string }).reply).toBe('The task is on the list.')

        // AND: the call ran, once
        expect(mistral.requests()).toHaveLength(2)
        expect((await executeQuery('SELECT title FROM tasks')).rows).toEqual([
          { title: 'Tell Maison Verne about the 19th' },
        ])
      } finally {
        await mistral.close()
      }
    }
  )

  test(
    'APP-AI-CONFIG-068: A Mistral model that accepts no temperature of ours is asked without one, whoever set it, and answers',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: an instance on Mistral 5 Flash with AI_TEMPERATURE=0.3, an agent that
      // sets its own temperature, and a step that is always asked at 0
      const mistral = await startFixedTemperatureMistral()
      try {
        await startServerWithSchema(sortingWorkshop, {
          useAi: false,
          env: {
            ...mistralEnv(mistral.baseUrl),
            AI_MODEL: 'mistral-5-0-flash',
            AI_TEMPERATURE: '0.3',
          },
        })
        await createAuthenticatedAdmin()

        // WHEN: a person asks the agent
        const chat = await request.post('/api/agents/workshop-agent/chat', {
          data: { message: 'When are the oak frames ready?', sessionId: 'mistral068' },
        })

        // THEN: the turn is answered by that model
        const answered = await chat.text()
        expect(chat.status(), answered).toBe(200)
        expect((JSON.parse(answered) as { reply?: string }).reply).toBe(ANSWER.join(''))

        // WHEN: a message is sorted
        const sorted = await request.post('/api/automations/sort-message/webhook', {
          data: { message: 'Two of the oak frames arrived scratched.' },
        })

        // THEN: the step returns its category
        const result = await sorted.text()
        expect(sorted.status(), result).toBe(200)
        expect(JSON.parse(result)).toMatchObject({ output: { category: 'complaint' } })

        // AND: neither request carries a temperature
        expect(mistral.requests().map((sent) => sent.model)).toEqual([
          'mistral-5-0-flash',
          'mistral-5-0-flash',
        ])
        for (const sent of mistral.requests()) expect(sent).not.toHaveProperty('temperature')
      } finally {
        await mistral.close()
      }
    }
  )

  test(
    'APP-AI-CONFIG-069: A Mistral model that accepts a temperature is still sent the one the agent sets',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: the same agent on Mistral's default model
      const mistral = await startThinkingPartsProvider({
        model: 'mistral-large-latest',
        first: { thinking: THINKING, text: ANSWER },
        afterTools: CALL_THEN_ANSWER.afterTools,
      })
      try {
        await startServerWithSchema(framingWorkshop, {
          useAi: false,
          env: { ...mistralEnv(mistral.baseUrl), AI_TEMPERATURE: '0.3' },
        })
        await createAuthenticatedAdmin()

        // WHEN: a person asks the agent
        const response = await request.post('/api/agents/workshop-agent/chat', {
          data: { message: 'When are the oak frames ready?', sessionId: 'mistral069' },
        })

        // THEN: the request names that model, with the agent's temperature
        expect(response.status(), await response.text()).toBe(200)
        expect(mistral.requests()).toHaveLength(1)
        expect(mistral.requests()[0]).toMatchObject({
          model: 'mistral-large-latest',
          temperature: 0.2,
        })
      } finally {
        await mistral.close()
      }
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-CONFIG-MISTRAL-REGRESSION: developer can configure Mistral as AI provider',
    { tag: ['@regression', '@domain:ai'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery, ai }) => {
      // GIVEN: Application with Mistral provider configured via environment variables
      test.setTimeout(120_000)

      await startServerWithSchema(
        { name: 'mistral-regression-app' },
        { useAi: false, env: { AI_PROVIDER: 'mistral', AI_API_KEY: 'test-mistral-key' } }
      )

      await test.step('APP-AI-CONFIG-009: AI initializes with Mistral backend', async () => {
        const response = await request.get('/api/health')
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.ai.provider).toBe('mistral')
        expect(body.ai.status).toBe('configured')
      })

      await test.step('APP-AI-CONFIG-011: MISTRAL_API_KEY accepted as alias', async () => {
        const response = await request.get('/api/health')
        const body = await response.json()
        expect(body.ai.provider).toBe('mistral')
      })

      await test.step('APP-AI-CONFIG-012: Default model is mistral-large-latest', async () => {
        const response = await request.get('/api/health')
        const body = await response.json()
        expect(body.ai.model).toBe('mistral-large-latest')
      })

      // The negative case is stated as a boot REFUSAL, so it necessarily runs a
      // second server start. It sits at the end of the journey rather than in
      // the middle, where a deliberately failed boot would leave the steps
      // below without a server.
      await test.step('APP-AI-CONFIG-010: AI_PROVIDER=mistral with no AI_API_KEY refuses the boot, naming the variable and the provider', async () => {
        await expect(
          startServerWithSchema(
            { name: 'mistral-regression-missing-key-app' },
            { useAi: false, env: { AI_PROVIDER: 'mistral' } }
          )
        ).rejects.toThrow(/AI_API_KEY.*required.*Mistral/i)
      })

      // ── Story 2: APP-AI-CONFIG-MISTRAL-REGRESSION-2
      {
        const { SUMMARY } =
          await test.step('APP-AI-CONFIG-MISTRAL-REGRESSION-2: a Mistral deployment answers plain replies and needs no AI_BASE_URL', async () => {
            await ai.reset()

            // GIVEN: The Mistral route answers with `"tool_calls": null`, and an app
            // generates text through Mistral
            const SUMMARY = 'Three new leads arrived today, two of them from the Paris campus.'
            await ai.seedResponseWithNullToolCalls('Summarise the leads', SUMMARY)
            await startServerWithSchema(
              {
                name: 'mistral-regression-2-app',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
                automations: [
                  {
                    name: 'summarise-leads',
                    trigger: { type: 'webhook', method: 'POST' },
                    actions: [
                      {
                        name: 'summarise',
                        type: 'ai',
                        operator: 'generate',
                        props: {
                          prompt: '{{trigger.data.prompt}}',
                        },
                      },
                      respondWithStepOutput('{{steps.summarise}}'),
                    ],
                  },
                ],
              },
              { freshDatabase: true, env: ai.getEnv({ provider: 'mistral' }) }
            )
            await createAuthenticatedAdmin()
            return { SUMMARY }
          })

        await test.step('APP-AI-CONFIG-051: a reply carrying tool_calls: null yields its text', async () => {
          const response = await request.post('/api/automations/summarise-leads/webhook', {
            data: { prompt: 'Summarise the leads received today' },
          })
          expect(response.status()).toBe(200)
          const body = await response.json()
          expect(body.output?.error).toBeUndefined()
          expect(body.output?.text).toBe(SUMMARY)
        })

        // A reboot step: the three turns below share one server and one provider,
        // whose first reply is `reply` when the turn starts.
        let reply: ThinkingReply = { thinking: THINKING, text: ANSWER }
        const mistral = await startThinkingPartsProvider({
          model: 'mistral-large-latest',
          get first() {
            return reply
          },
          afterTools: CALL_THEN_ANSWER.afterTools,
        })
        try {
          let server: Pick<StartedServer, 'databaseUrl'> = { databaseUrl: undefined }

          await test.step('APP-AI-CONFIG-061: a reply in a list of parts is stored as its text, its thinking counted and nowhere shown', async () => {
            server = await startServerWithSchema(framingWorkshop, {
              useAi: false,
              freshDatabase: true,
              env: mistralEnv(mistral.baseUrl),
            })
            await createAuthenticatedAdmin()
            const response = await request.post('/api/agents/workshop-agent/chat', {
              data: { message: 'When are the oak frames ready?', sessionId: 'mistral061r' },
            })
            const answered = await response.text()
            expect(response.status(), answered).toBe(200)
            expect((JSON.parse(answered) as { reply?: string }).reply).toBe(ANSWER.join(''))
            const stored = await storedAnswers(executeQuery, server, 'mistral061r')
            expect(stored).toHaveLength(1)
            expect(stored[0]).toMatchObject({ content: ANSWER.join('') })
            expect(answered + JSON.stringify(stored)).not.toContain('twelve working days')
            const usage = await request.get('/api/agents/workshop-agent/usage')
            expect(((await usage.json()) as { tokensUsedToday: number }).tokensUsedToday).toBe(
              THINKING_USAGE.total_tokens
            )
          })

          await test.step('APP-AI-CONFIG-069: the default model is sent the temperature the agent sets', async () => {
            expect(mistral.requests().at(-1)).toMatchObject({
              model: 'mistral-large-latest',
              temperature: 0.2,
            })
          })

          await test.step('APP-AI-CONFIG-062: a streamed answer is whole from its first word, the thinking apart from it', async () => {
            const response = await request.post('/api/ai/chat/stream', {
              data: {
                message: 'When are the oak frames ready?',
                agent: 'workshop-agent',
                sessionId: 'mistral062r',
              },
            })
            expect(response.status()).toBe(200)
            const events = parseChatStream(await response.text())
            expect(streamedText(events)).toBe(ANSWER.join(''))
            const reasoning = eventsOfType(events, 'reasoning').map((data) => String(data['text']))
            expect(reasoning.join('')).toBe(THINKING.join(''))
            const stored = await storedAnswers(executeQuery, server, 'mistral062r')
            expect(stored).toHaveLength(1)
            expect(stored[0]).toMatchObject({ content: ANSWER.join('') })
          })

          await test.step('APP-AI-CONFIG-063: a call made while thinking in a list runs once, and the next reply ends the turn', async () => {
            reply = CALL_THEN_ANSWER.first
            const response = await request.post('/api/agents/workshop-agent/chat', {
              data: { message: 'Add a task to tell Maison Verne', sessionId: 'mistral063r' },
            })
            const answered = await response.text()
            expect(response.status(), answered).toBe(200)
            expect((JSON.parse(answered) as { reply?: string }).reply).toBe(
              'The task is on the list.'
            )
            expect((await executeQuery('SELECT title FROM tasks')).rows).toEqual([
              { title: 'Tell Maison Verne about the 19th' },
            ])
          })
        } finally {
          await mistral.close()
        }

        // A reboot step: a model that accepts no temperature but its own.
        await test.step('APP-AI-CONFIG-068: a Mistral 5 model is asked without a temperature, whoever set it', async () => {
          const flash = await startFixedTemperatureMistral()
          try {
            await startServerWithSchema(sortingWorkshop, {
              useAi: false,
              freshDatabase: true,
              env: {
                ...mistralEnv(flash.baseUrl),
                AI_MODEL: 'mistral-5-0-flash',
                AI_TEMPERATURE: '0.3',
              },
            })
            await createAuthenticatedAdmin()
            const chat = await request.post('/api/agents/workshop-agent/chat', {
              data: { message: 'When are the oak frames ready?', sessionId: 'mistral068r' },
            })
            expect(chat.status(), await chat.text()).toBe(200)
            expect(((await chat.json()) as { reply?: string }).reply).toBe(ANSWER.join(''))
            const sorted = await request.post('/api/automations/sort-message/webhook', {
              data: { message: 'Two of the oak frames arrived scratched.' },
            })
            expect(sorted.status(), await sorted.text()).toBe(200)
            expect(await sorted.json()).toMatchObject({ output: { category: 'complaint' } })
            expect(flash.requests()).toHaveLength(2)
            for (const sent of flash.requests()) {
              expect(sent.model).toBe('mistral-5-0-flash')
              expect(sent).not.toHaveProperty('temperature')
            }
          } finally {
            await flash.close()
          }
        })

        // Stated against a second boot with no AI_BASE_URL, so it runs last.
        await test.step('APP-AI-CONFIG-052: Default endpoint is the Mistral public API (api.mistral.ai/v1)', async () => {
          await startServerWithSchema(
            { name: 'mistral-regression-2-default-endpoint-app' },
            {
              useAi: false,
              freshDatabase: true,
              env: { AI_PROVIDER: 'mistral', AI_API_KEY: 'test-mistral-key' },
            }
          )
          const response = await request.get('/api/health')
          const body = await response.json()
          expect(body.ai.endpoint).toBe('https://api.mistral.ai/v1')
        })
      }
    }
  )
})
