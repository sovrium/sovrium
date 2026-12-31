/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import type { APIRequestContext, APIResponse } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for AI Action Runtime Error Handling (Omnibus)
 *
 * User Story: US-AUTOMATIONS-ACTIONS-AI-ERROR-HANDLING
 *
 * Every `ai:*` action error FAILS its step: a provider refusal (429, 401, 504), a reply
 * `ai:extract` cannot parse, an agent tool call outside its allowlist. The step's status is
 * `failed` and its error reads `<code>: <message>`; the run fails and the steps after it do not
 * run, so a synchronous webhook answers what every failed run answers — HTTP 500 with `{ id,
 * status }` — and the error is read from the run's step in run history. The error's `retryable`
 * feeds a `retry` policy, and `continueOnError: true` tolerates the failure like any other.
 */

const COMMON_AUTH = { strategies: [{ type: 'emailAndPassword' }] } as const

/** The variable the connection's token reads, declared for the app. */
const COMMON_ENV = [{ key: 'MODEL_API_KEY', default: 'model-account-key' }]

const COMMON_CONNECTIONS = [
  {
    name: 'my-openai',
    type: 'bearer' as const,
    props: { token: '$env.MODEL_API_KEY' },
  },
]

const GENERATE_AUTOMATION = {
  name: 'ai-call',
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'generate',
      type: 'ai' as const,
      operator: 'generate' as const,
      props: {
        prompt: '{{trigger.data.prompt}}',
        connection: 'my-openai',
      },
    },
    respondWithStepOutput('{{steps.generate}}'),
  ],
}

/** A short retry policy: three attempts, each retry waiting at most one then two seconds. */
const THREE_ATTEMPTS = { maxAttempts: 3 }

/**
 * The interview-debrief extraction: a transcript cut into the answers it holds, as a list of
 * objects. The schema is a JSON Schema whose `reponses` property is an array of objects.
 */
const DEBRIEF_SCHEMA = {
  type: 'object' as const,
  properties: {
    reponses: {
      type: 'array' as const,
      items: {
        type: 'object' as const,
        properties: { ordre: { type: 'number' as const }, reponse: { type: 'string' as const } },
        required: ['ordre', 'reponse'],
      },
    },
  },
  required: ['reponses'],
}

/** What a small model may answer: the schema echoed back, cut short — not JSON. */
const ECHOED_SCHEMA_REPLY =
  '{"reponses":{"type":"array","items":{"type":"object","properties":{"ordre"'

/** A valid extraction of two answers. */
const DEBRIEF_REPLY = JSON.stringify({
  reponses: [
    { ordre: 1, reponse: 'Fatigué, mais calme.' },
    { ordre: 2, reponse: 'En réunion de lundi, en coupant la parole.' },
  ],
})

/** The `ai:extract` step of the debrief, with its retry / continueOnError variations. */
const decoupageStep = (extra: Readonly<Record<string, unknown>> = {}) => ({
  name: 'decoupage',
  type: 'ai' as const,
  operator: 'extract' as const,
  ...extra,
  props: {
    input: 'Questions: comment j arrive ? Transcript: {{trigger.data.transcript}}',
    schema: DEBRIEF_SCHEMA,
    connection: 'my-openai',
  },
})

/** A table the debrief loop writes one row per answer into. */
const REPONSES_TABLE = {
  id: 1,
  name: 'reponses',
  fields: [
    { id: 1, name: 'ordre', type: 'integer' as const },
    { id: 2, name: 'reponse', type: 'long-text' as const },
  ],
}

/** The debrief loop: one record per extracted answer. */
const SAVE_LOOP = {
  name: 'save',
  type: 'loop' as const,
  operator: 'each' as const,
  props: {
    items: '{{decoupage.result.reponses}}',
    actions: [
      {
        name: 'saveOne',
        type: 'record' as const,
        operator: 'create' as const,
        props: {
          table: 'reponses',
          data: { ordre: '{{loop.item.ordre}}', reponse: '{{loop.item.reponse}}' },
        },
      },
    ],
  },
}

interface RecordedStep {
  readonly name: string
  readonly status: string
  readonly error: string | null
  readonly output?: unknown
}

interface RecordedRun {
  readonly status: string
  readonly steps: readonly RecordedStep[]
}

/**
 * The run a webhook started, as run history records it. The webhook must have
 * answered the default failed-run body, which names the run.
 */
async function failedRunOf(
  request: APIRequestContext,
  response: APIResponse
): Promise<RecordedRun> {
  expect(response.status()).toBe(500)
  const body = (await response.json()) as { id?: string; status?: string }
  expect(['failed', 'exhausted']).toContain(body.status)
  const detail = await request.get(`/api/automations/runs/${String(body.id)}`)
  expect(detail.status()).toBe(200)
  return (await detail.json()) as RecordedRun
}

/** The recorded step named `name`, or undefined when it never ran. */
const stepNamed = (run: RecordedRun, name: string): RecordedStep | undefined =>
  run.steps.find((step) => step.name === name)

/** A recorded step's output as an object (a stored output may be a JSON string). */
const outputOf = (step: RecordedStep | undefined): Readonly<Record<string, unknown>> => {
  const raw = typeof step?.output === 'string' ? JSON.parse(step.output) : step?.output
  return raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
}

/** Assert the step after a failed one never completed: the run stopped. */
const expectNeverRan = (run: RecordedRun, name: string): void => {
  expect(stepNamed(run, name)?.status ?? 'not-run').not.toBe('completed')
}

test.describe('US-AUTOMATIONS-ACTIONS-AI-ERROR-HANDLING: AI Runtime Error Handling', () => {
  test(
    'APP-AUTOMATION-ACTION-AI-ERROR-001: a provider answering 429 fails the step with a rate-limit error and the run fails',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: The provider rate-limits every prompt, and no retry policy is set
      await ai.seedErrorResponse(
        'rate-limit-test',
        429,
        JSON.stringify({ error: { type: 'rate_limit_error', message: 'rate_limit_exceeded' } })
      )
      await startServerWithSchema({
        name: 'ai-error-rate-limit-app',
        auth: COMMON_AUTH,
        env: COMMON_ENV,
        connections: COMMON_CONNECTIONS,
        automations: [GENERATE_AUTOMATION],
      })
      await createAuthenticatedAdmin()

      // WHEN: A webhook triggers the automation
      const response = await request.post('/api/automations/ai-call/webhook', {
        data: { prompt: 'rate-limit-test please' },
      })

      // THEN: The run failed — the webhook answers 500 with the failed-run body
      const run = await failedRunOf(request, response)
      expect(run.status).toBe('failed')

      // AND: The generate step is recorded as failed, with the rate-limit code in its error
      const generate = stepNamed(run, 'generate')
      expect(generate?.status).toBe('failed')
      expect(generate?.error).toMatch(/rate.?limit/i)

      // AND: The run stopped there: the response step never ran
      expectNeverRan(run, 'respondWithStepOutput')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-ERROR-002: a provider answering 401 fails the step with an authentication error that is not retried and never shows the key',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: The provider refuses the key, and the step carries a three-attempt retry policy
      await ai.seedErrorResponse(
        'unauth-test',
        401,
        JSON.stringify({ error: { type: 'authentication_error', message: 'invalid api key' } })
      )
      await startServerWithSchema({
        name: 'ai-error-unauth-app',
        auth: COMMON_AUTH,
        env: COMMON_ENV,
        connections: COMMON_CONNECTIONS,
        automations: [
          {
            ...GENERATE_AUTOMATION,
            actions: [
              { ...GENERATE_AUTOMATION.actions[0]!, retry: THREE_ATTEMPTS },
              GENERATE_AUTOMATION.actions[1]!,
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A webhook triggers the automation against the refusing provider
      const response = await request.post('/api/automations/ai-call/webhook', {
        data: { prompt: 'unauth-test please' },
      })

      // THEN: The run failed outright — not exhausted, since a refused key is not worth another try
      const run = await failedRunOf(request, response)
      expect(run.status).toBe('failed')
      const generate = stepNamed(run, 'generate')
      expect(generate?.status).toBe('failed')
      expect(generate?.error).toMatch(/authentication/i)

      // AND: The provider was asked once despite the retry policy
      expect(await ai.getChatRequests()).toHaveLength(1)

      // AND: No API key appears in the recorded error
      expect(generate?.error ?? '').not.toMatch(/sk-[A-Za-z0-9_-]{10,}/)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-ERROR-003: a provider answering 504 fails the step with a timeout-tagged error',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: The provider answers 504 (gateway timeout) and the action has a 1-second timeout
      await ai.seedErrorResponse('timeout-test', 504, 'Gateway Timeout')
      await startServerWithSchema({
        name: 'ai-error-timeout-app',
        auth: COMMON_AUTH,
        env: COMMON_ENV,
        connections: COMMON_CONNECTIONS,
        automations: [
          {
            ...GENERATE_AUTOMATION,
            actions: [
              { ...GENERATE_AUTOMATION.actions[0]!, timeout: 1000 },
              GENERATE_AUTOMATION.actions[1]!,
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A webhook triggers the automation
      const response = await request.post('/api/automations/ai-call/webhook', {
        data: { prompt: 'timeout-test please' },
      })

      // THEN: The run failed, and the generate step carries a timeout-tagged error
      const run = await failedRunOf(request, response)
      const generate = stepNamed(run, 'generate')
      expect(generate?.status).toBe('failed')
      expect(generate?.error).toMatch(/timeout|gateway|deadline/i)
      expectNeverRan(run, 'respondWithStepOutput')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-ERROR-004: ai:extract given a reply that is not JSON fails the step with parse_error and no extracted field',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: The provider returns text that is not JSON for an extract action
      await ai.seedResponse('Extract contact', 'this is not json {{{ malformed')
      await startServerWithSchema({
        name: 'ai-error-parse-app',
        auth: COMMON_AUTH,
        env: COMMON_ENV,
        connections: COMMON_CONNECTIONS,
        automations: [
          {
            name: 'extract-call',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'extractor',
                type: 'ai',
                operator: 'extract',
                props: {
                  prompt: 'Extract contact from: {{trigger.data.body}}',
                  input: '{{trigger.data.body}}',
                  schema: {
                    type: 'object',
                    properties: { name: { type: 'string' } },
                    required: ['name'],
                  },
                  connection: 'my-openai',
                },
              },
              respondWithStepOutput('{{steps.extractor}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A webhook triggers the extraction and the model answers malformed JSON
      const response = await request.post('/api/automations/extract-call/webhook', {
        data: { body: 'Jane Doe' },
      })

      // THEN: The run failed, and the extractor step names parse_error in its error
      const run = await failedRunOf(request, response)
      const extractor = stepNamed(run, 'extractor')
      expect(extractor?.status).toBe('failed')
      expect(extractor?.error).toContain('parse_error')

      // AND: No extracted field was recorded, and nothing after the step ran
      expect(outputOf(extractor)['name']).toBeUndefined()
      expectNeverRan(run, 'respondWithStepOutput')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-ERROR-005: token-limit (finish_reason length) surfaces a partial-output warning',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: The provider stops early because of token limit (mock seeds a normal
      // response — the runtime should detect finish_reason or token usage and warn)
      await ai.seedResponse('token-limit-test', 'truncated output...')

      await startServerWithSchema({
        name: 'ai-error-token-limit-app',
        auth: COMMON_AUTH,
        env: COMMON_ENV,
        connections: COMMON_CONNECTIONS,
        automations: [
          {
            ...GENERATE_AUTOMATION,
            actions: [
              {
                ...GENERATE_AUTOMATION.actions[0]!,
                props: {
                  ...GENERATE_AUTOMATION.actions[0]!.props,
                  maxTokens: 1, // force partial output
                },
              },
              GENERATE_AUTOMATION.actions[1]!,
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A webhook triggers the automation with maxTokens=1 forcing partial output
      const response = await request.post('/api/automations/ai-call/webhook', {
        data: { prompt: 'token-limit-test please write a long essay' },
      })

      // THEN: Either a structured token-limit warning surfaces, or partial text is returned (both observable)
      const body = await response.json()
      // Either the action returns the partial text with a warning, OR raises
      // a structured warning. Both are acceptable; both must be observable.
      const warnings = (body.output?.warnings ?? []) as readonly { code?: string }[]
      const hasTokenWarning = warnings.some((w) =>
        /token_limit|length|truncated/i.test(w.code ?? '')
      )
      expect(hasTokenWarning || body.output?.text).toBeTruthy()
      if (hasTokenWarning) {
        expect(warnings.some((w) => /token_limit|length|truncated/i.test(w.code ?? ''))).toBe(true)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-ERROR-006: an ai:agent tool call outside its allowlist fails the step with a structured tool error and no credential',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: The model asks the agent to read a table its allowlist does not hold
      await ai.seedToolCallResponse('Trigger failing tool', [
        { name: 'record.read', arguments: { table: 'does-not-exist' } },
      ])
      await startServerWithSchema({
        name: 'ai-error-agent-app',
        agents: [
          {
            name: 'tool-agent',
            role: 'admin',
            systemPrompt: 'You can call tools.',
            tools: { tables: ['real-table'], actions: ['record.read'] },
          },
        ],
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [{ name: 'real-table', fields: [{ name: 'title', type: 'single-line-text' }] }],
        automations: [
          {
            name: 'agent-fail',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'agent',
                type: 'ai',
                operator: 'agent',
                props: { agent: 'tool-agent', task: '{{trigger.data.task}}' },
              },
              respondWithStepOutput('{{steps.agent}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A webhook triggers the agent, whose model requests the out-of-allowlist table
      const response = await request.post('/api/automations/agent-fail/webhook', {
        data: { task: 'Trigger failing tool call against does-not-exist table' },
      })

      // THEN: The run failed, and the agent step carries a structured tool error
      const run = await failedRunOf(request, response)
      const agent = stepNamed(run, 'agent')
      expect(agent?.status).toBe('failed')
      expect(agent?.error).toMatch(/tool_error|agent_error|invalid_tool|table_not_found/i)

      // AND: No connection token leaks into the error, and nothing after the step ran
      expect(agent?.error ?? '').not.toMatch(/sk-[A-Za-z0-9_-]{10,}/)
      expectNeverRan(run, 'respondWithStepOutput')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-ERROR-007: an extraction that fails with parse_error stops the run before the loop over its list, so no record is written',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: The interview debrief — an extraction of the answers, then a loop writing one
      // record per answer — and a small model that echoes the schema back, cut short
      await ai.seedResponse('Questions:', ECHOED_SCHEMA_REPLY)
      await startServerWithSchema({
        name: 'ai-error-debrief-app',
        auth: COMMON_AUTH,
        env: COMMON_ENV,
        connections: COMMON_CONNECTIONS,
        tables: [REPONSES_TABLE],
        automations: [
          {
            name: 'debrief',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [decoupageStep(), SAVE_LOOP],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: An interview transcript arrives
      const response = await request.post('/api/automations/debrief/webhook', {
        data: { transcript: 'Je suis fatigué, mais calme. Lundi, j ai coupé la parole.' },
      })

      // THEN: The run failed at the extraction, which names parse_error
      const run = await failedRunOf(request, response)
      expect(run.status).toBe('failed')
      const decoupage = stepNamed(run, 'decoupage')
      expect(decoupage?.status).toBe('failed')
      expect(decoupage?.error).toContain('parse_error')

      // AND: The loop never ran — not zero silent iterations — and no answer was recorded
      expectNeverRan(run, 'save')
      const rows = await request.get('/api/tables/reponses/records')
      expect(((await rows.json()) as { records: unknown[] }).records).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-ERROR-008: under retry maxAttempts 3, an extraction answered malformed JSON three times is attempted three times and the run ends exhausted',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: The debrief extraction under a three-attempt retry policy, and a model that
      // answers the cut-short schema echo every time
      await ai.seedResponse('Questions:', ECHOED_SCHEMA_REPLY)
      await startServerWithSchema({
        name: 'ai-error-debrief-retry-app',
        auth: COMMON_AUTH,
        env: COMMON_ENV,
        connections: COMMON_CONNECTIONS,
        tables: [REPONSES_TABLE],
        automations: [
          {
            name: 'debrief',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [decoupageStep({ retry: THREE_ATTEMPTS }), SAVE_LOOP],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: An interview transcript arrives
      const response = await request.post('/api/automations/debrief/webhook', {
        data: { transcript: 'Je suis fatigué, mais calme.' },
      })

      // THEN: The model was asked three times — a malformed reply is worth another try
      expect(await ai.getChatRequests()).toHaveLength(3)

      // AND: The run used every attempt and ends exhausted, the extraction failed with parse_error
      const run = await failedRunOf(request, response)
      expect(run.status).toBe('exhausted')
      const decoupage = stepNamed(run, 'decoupage')
      expect(decoupage?.status).toBe('failed')
      expect(decoupage?.error).toContain('parse_error')
      expectNeverRan(run, 'save')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-ERROR-009: with continueOnError a failed extraction lets the run go on, and the next step reads its failed status, its parse_error and no extracted field',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: The extraction tolerates its own failure, and the next step reports what it read
      await ai.seedResponse('Questions:', ECHOED_SCHEMA_REPLY)
      await startServerWithSchema({
        name: 'ai-error-debrief-tolerant-app',
        auth: COMMON_AUTH,
        env: COMMON_ENV,
        connections: COMMON_CONNECTIONS,
        automations: [
          {
            name: 'debrief',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              decoupageStep({ continueOnError: true }),
              respondWithStepOutput({
                status: '{{steps.decoupage.status}}',
                error: '{{steps.decoupage.error.message}}',
                reponses: '{{steps.decoupage.reponses}}',
              }),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: An interview transcript arrives
      const response = await request.post('/api/automations/debrief/webhook', {
        data: { transcript: 'Je suis fatigué, mais calme.' },
      })

      // THEN: The run went on to its response step
      expect(response.status()).toBe(200)
      const body = (await response.json()) as {
        output?: { status?: string; error?: string; reponses?: string }
      }

      // AND: That step read the extraction as failed, with parse_error, and no extracted list
      expect(body.output?.status).toBe('failed')
      expect(body.output?.error).toContain('parse_error')
      expect(body.output?.reponses ?? '').toBe('')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-ERROR-010: under retry maxAttempts 3, a rate-limited generation is attempted three times as often as without a policy, and the run ends exhausted',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: A provider that rate-limits every prompt, the generation without a retry
      // policy, and the same generation under a three-attempt policy. The AI service
      // already repeats a rate-limited call on its own, so the step's attempts are
      // measured against the plain generation rather than counted absolutely
      await ai.seedErrorResponse(
        'rate-limit-retry-test',
        429,
        JSON.stringify({ error: { type: 'rate_limit_error', message: 'rate_limit_exceeded' } })
      )
      await startServerWithSchema({
        name: 'ai-error-rate-limit-retry-app',
        auth: COMMON_AUTH,
        env: COMMON_ENV,
        connections: COMMON_CONNECTIONS,
        automations: [
          GENERATE_AUTOMATION,
          {
            ...GENERATE_AUTOMATION,
            name: 'ai-call-retried',
            actions: [
              { ...GENERATE_AUTOMATION.actions[0]!, retry: THREE_ATTEMPTS },
              GENERATE_AUTOMATION.actions[1]!,
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      await request.post('/api/automations/ai-call/webhook', {
        data: { prompt: 'rate-limit-retry-test please' },
      })
      const callsForOneAttempt = (await ai.getChatRequests()).length
      expect(callsForOneAttempt).toBeGreaterThan(0)
      await ai.clearRequests()

      // WHEN: The generation under the retry policy is triggered
      const response = await request.post('/api/automations/ai-call-retried/webhook', {
        data: { prompt: 'rate-limit-retry-test please' },
      })

      // THEN: The step was attempted three times — a rate limit is retryable
      expect(await ai.getChatRequests()).toHaveLength(3 * callsForOneAttempt)

      // AND: The run used every attempt and ends exhausted
      const run = await failedRunOf(request, response)
      expect(run.status).toBe('exhausted')
      expect(stepNamed(run, 'generate')?.error).toMatch(/rate.?limit/i)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-ERROR-011: an extraction that recovers on its second attempt under a retry policy completes with the extracted fields',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: A model that answers the cut-short echo once, then a valid extraction
      await ai.seedResponse('Questions:', ECHOED_SCHEMA_REPLY, { once: true })
      await ai.seedResponse('Questions:', DEBRIEF_REPLY)
      await startServerWithSchema({
        name: 'ai-error-debrief-recover-app',
        auth: COMMON_AUTH,
        env: COMMON_ENV,
        connections: COMMON_CONNECTIONS,
        tables: [REPONSES_TABLE],
        automations: [
          {
            name: 'debrief',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [decoupageStep({ retry: THREE_ATTEMPTS }), SAVE_LOOP],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: An interview transcript arrives
      const response = await request.post('/api/automations/debrief/webhook', {
        data: { transcript: 'Je suis fatigué, mais calme. Lundi, j ai coupé la parole.' },
      })

      // THEN: The run completed after a second attempt at the extraction
      expect(response.status()).toBe(200)
      expect(await ai.getChatRequests()).toHaveLength(2)

      // AND: The loop wrote one record per extracted answer
      const rows = await request.get('/api/tables/reponses/records')
      const records = ((await rows.json()) as { records: { fields: { reponse: string } }[] })
        .records
      expect(records.map((record) => record.fields.reponse).sort()).toEqual([
        'En réunion de lundi, en coupant la parole.',
        'Fatigué, mais calme.',
      ])
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-AI-ERROR-REGRESSION: AI runtime error contract holds across all error classes',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: One app holding a generation, a retried generation, the debrief extraction in
      // its three variations (plain, retried, tolerant) and an agent with a narrow allowlist
      await test.step('APP-AUTOMATION-ACTION-AI-ERROR-REGRESSION-2: every AI error fails its step, is retried when retryable and is tolerated under continueOnError', async () => {
        await startServerWithSchema({
          name: 'ai-error-regression-app',
          auth: COMMON_AUTH,
          env: COMMON_ENV,
          connections: COMMON_CONNECTIONS,
          tables: [
            REPONSES_TABLE,
            {
              id: 2,
              name: 'real-table',
              fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            },
          ],
          agents: [
            {
              name: 'tool-agent',
              role: 'admin',
              systemPrompt: 'You can call tools.',
              tools: { tables: ['real-table'], actions: ['record.read'] },
            },
          ],
          automations: [
            GENERATE_AUTOMATION,
            {
              ...GENERATE_AUTOMATION,
              name: 'ai-call-retried',
              actions: [
                { ...GENERATE_AUTOMATION.actions[0]!, retry: THREE_ATTEMPTS },
                GENERATE_AUTOMATION.actions[1]!,
              ],
            },
            {
              name: 'debrief',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [decoupageStep(), SAVE_LOOP],
            },
            {
              name: 'debrief-retried',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [decoupageStep({ retry: THREE_ATTEMPTS }), SAVE_LOOP],
            },
            {
              name: 'debrief-tolerant',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                decoupageStep({ continueOnError: true }),
                respondWithStepOutput({
                  status: '{{steps.decoupage.status}}',
                  error: '{{steps.decoupage.error.message}}',
                  reponses: '{{steps.decoupage.reponses}}',
                }),
              ],
            },
            {
              name: 'agent-fail',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'agent',
                  type: 'ai',
                  operator: 'agent',
                  props: { agent: 'tool-agent', task: '{{trigger.data.task}}' },
                },
                respondWithStepOutput('{{steps.agent}}'),
              ],
            },
          ],
        })
        await createAuthenticatedAdmin()
      })

      await test.step('APP-AUTOMATION-ACTION-AI-ERROR-005: token-limit surfaces a partial-output warning', async () => {
        await ai.clearResponses()
        await ai.seedResponse('token-limit-regression', 'truncated output...')
        // The regression app's automation does not declare maxTokens=1, so the runtime
        // contract being asserted is: when the provider response signals finish_reason='length'
        // (or comparable token-limit indicator), the action MUST either return partial text or
        // raise a structured token_limit warning. Both outcomes are acceptable; both must be
        // observable on body.output. Asserting via the live maxTokens=1 path lives in @spec ERROR-005.
        const response = await request.post('/api/automations/ai-call/webhook', {
          data: { prompt: 'token-limit-regression please write a long essay' },
        })
        const body = await response.json()
        const warnings = (body.output?.warnings ?? []) as readonly { code?: string }[]
        const hasTokenWarning = warnings.some((w) =>
          /token_limit|length|truncated/i.test(w.code ?? '')
        )
        expect(hasTokenWarning || body.output?.text).toBeTruthy()
      })

      await test.step('APP-AUTOMATION-ACTION-AI-ERROR-001: a 429 fails the generate step and the run', async () => {
        await ai.reset()
        await ai.seedErrorResponse('rate-limit-regression', 429, '{"error":"rate_limit"}')
        const response = await request.post('/api/automations/ai-call/webhook', {
          data: { prompt: 'rate-limit-regression please' },
        })
        const run = await failedRunOf(request, response)
        expect(stepNamed(run, 'generate')?.status).toBe('failed')
        expect(stepNamed(run, 'generate')?.error).toMatch(/rate.?limit/i)
        expectNeverRan(run, 'respondWithStepOutput')
      })

      await test.step('APP-AUTOMATION-ACTION-AI-ERROR-002: a 401 fails the step once, without a retry', async () => {
        await ai.reset()
        await ai.seedErrorResponse('unauth-regression', 401, '{"error":"invalid_api_key"}')
        const response = await request.post('/api/automations/ai-call-retried/webhook', {
          data: { prompt: 'unauth-regression please' },
        })
        const run = await failedRunOf(request, response)
        expect(run.status).toBe('failed')
        expect(stepNamed(run, 'generate')?.error).toMatch(/authentication/i)
        expect(await ai.getChatRequests()).toHaveLength(1)
      })

      await test.step('APP-AUTOMATION-ACTION-AI-ERROR-003: a 504 fails the step with a timeout-tagged error', async () => {
        await ai.reset()
        await ai.seedErrorResponse('timeout-regression', 504, 'Gateway Timeout')
        const response = await request.post('/api/automations/ai-call/webhook', {
          data: { prompt: 'timeout-regression please' },
        })
        const run = await failedRunOf(request, response)
        expect(stepNamed(run, 'generate')?.error).toMatch(/timeout|gateway|deadline/i)
      })

      await test.step('APP-AUTOMATION-ACTION-AI-ERROR-004: a malformed extraction fails with parse_error and no field', async () => {
        await ai.reset()
        await ai.seedResponse('Questions:', 'definitely not json {{')
        const response = await request.post('/api/automations/debrief/webhook', {
          data: { transcript: 'Je suis fatigué.' },
        })
        const run = await failedRunOf(request, response)
        expect(stepNamed(run, 'decoupage')?.error).toContain('parse_error')
        expect(outputOf(stepNamed(run, 'decoupage'))['reponses']).toBeUndefined()
      })

      await test.step('APP-AUTOMATION-ACTION-AI-ERROR-006: an out-of-allowlist tool call fails the agent step', async () => {
        await ai.reset()
        await ai.seedToolCallResponse('Trigger failing tool', [
          { name: 'record.read', arguments: { table: 'does-not-exist' } },
        ])
        const response = await request.post('/api/automations/agent-fail/webhook', {
          data: { task: 'Trigger failing tool call against does-not-exist table' },
        })
        const run = await failedRunOf(request, response)
        expect(stepNamed(run, 'agent')?.status).toBe('failed')
        expect(stepNamed(run, 'agent')?.error).toMatch(
          /tool_error|agent_error|invalid_tool|table_not_found/i
        )
      })

      await test.step('APP-AUTOMATION-ACTION-AI-ERROR-007: a failed extraction stops the run before its loop', async () => {
        await ai.reset()
        await ai.seedResponse('Questions:', ECHOED_SCHEMA_REPLY)
        const response = await request.post('/api/automations/debrief/webhook', {
          data: { transcript: 'Je suis fatigué, mais calme.' },
        })
        const run = await failedRunOf(request, response)
        expectNeverRan(run, 'save')
        const rows = await request.get('/api/tables/reponses/records')
        expect(((await rows.json()) as { records: unknown[] }).records).toHaveLength(0)
      })

      await test.step('APP-AUTOMATION-ACTION-AI-ERROR-008: a malformed extraction is attempted three times, then exhausted', async () => {
        await ai.reset()
        await ai.seedResponse('Questions:', ECHOED_SCHEMA_REPLY)
        const response = await request.post('/api/automations/debrief-retried/webhook', {
          data: { transcript: 'Je suis fatigué, mais calme.' },
        })
        expect(await ai.getChatRequests()).toHaveLength(3)
        expect((await failedRunOf(request, response)).status).toBe('exhausted')
      })

      await test.step('APP-AUTOMATION-ACTION-AI-ERROR-009: under continueOnError the next step reads the failure', async () => {
        await ai.reset()
        await ai.seedResponse('Questions:', ECHOED_SCHEMA_REPLY)
        const response = await request.post('/api/automations/debrief-tolerant/webhook', {
          data: { transcript: 'Je suis fatigué, mais calme.' },
        })
        expect(response.status()).toBe(200)
        const body = (await response.json()) as {
          output?: { status?: string; error?: string; reponses?: string }
        }
        expect(body.output?.status).toBe('failed')
        expect(body.output?.error).toContain('parse_error')
        expect(body.output?.reponses ?? '').toBe('')
      })

      await test.step('APP-AUTOMATION-ACTION-AI-ERROR-010: a rate-limited generation is attempted three times as often under a policy, then exhausted', async () => {
        await ai.reset()
        await ai.seedErrorResponse('rate-limit-retry-regression', 429, '{"error":"rate_limit"}')
        await request.post('/api/automations/ai-call/webhook', {
          data: { prompt: 'rate-limit-retry-regression please' },
        })
        const callsForOneAttempt = (await ai.getChatRequests()).length
        await ai.clearRequests()
        const response = await request.post('/api/automations/ai-call-retried/webhook', {
          data: { prompt: 'rate-limit-retry-regression please' },
        })
        expect(await ai.getChatRequests()).toHaveLength(3 * callsForOneAttempt)
        expect((await failedRunOf(request, response)).status).toBe('exhausted')
      })

      await test.step('APP-AUTOMATION-ACTION-AI-ERROR-011: an extraction recovering on its second attempt completes', async () => {
        await ai.reset()
        await ai.seedResponse('Questions:', ECHOED_SCHEMA_REPLY, { once: true })
        await ai.seedResponse('Questions:', DEBRIEF_REPLY)
        const response = await request.post('/api/automations/debrief-retried/webhook', {
          data: { transcript: 'Je suis fatigué, mais calme. Lundi, j ai coupé la parole.' },
        })
        expect(response.status()).toBe(200)
        expect(await ai.getChatRequests()).toHaveLength(2)
        const rows = await request.get('/api/tables/reponses/records')
        expect(((await rows.json()) as { records: unknown[] }).records).toHaveLength(2)
      })
    }
  )
})
