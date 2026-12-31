/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import {
  startChatCompletionsProvider,
  textReply,
  type ReceivedChatRequest,
} from '@/specs/helpers/chat-completions-provider'
import {
  answerLimitOf,
  startThinkingInsideLimitProvider,
} from '@/specs/helpers/thinking-parts-provider'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for AI Extract Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-AI-EXTRACT
 *
 * Wire-format contract: `ai:extract` sends an input text + a JSON Schema to the
 * configured LLM provider and constrains the response to JSON matching that
 * schema. This spec verifies:
 *   - `schema` is a real JSON Schema (`type: 'object'`, `properties`, `required`)
 *   - The provider request body includes a `response_format` constraint
 *     matching the supplied schema
 *   - `output` is a parsed JSON object with all expected properties
 *   - Template interpolation works for `{{trigger.data.*}}` in `input`
 *
 * Determinism: the mock provider is seeded to return a JSON string matching the
 * schema; the action runtime parses and exposes it as `output`.
 */

const EXTRACTION_PATTERN = 'Extract contact'
const SEEDED_CONTACT = {
  name: 'Jane Doe',
  email: 'jane@acme.example',
  phone: '555-0123',
  company: 'Acme Corp',
}

const CONTACT_SCHEMA = {
  type: 'object' as const,
  properties: {
    name: { type: 'string' as const },
    email: { type: 'string' as const, format: 'email' as const },
    phone: { type: 'string' as const },
    company: { type: 'string' as const },
  },
  required: ['name', 'email'] as const,
  additionalProperties: false,
}

/** What a supplier invoice holds: an open object, one number with a lowest value. */
const INVOICE_SCHEMA = {
  type: 'object' as const,
  properties: {
    supplier: { type: 'string' as const },
    total: { type: 'number' as const, minimum: 0 },
    currency: { type: 'string' as const, enum: ['EUR', 'USD'] },
  },
  required: ['supplier', 'total'] as const,
}

const INVOICE = { supplier: 'Bois et Cadres', total: 1240.5, currency: 'EUR' }

/** An accounts desk that reads each supplier invoice it is sent. */
const invoiceDesk = {
  name: 'accounts-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  automations: [
    {
      name: 'read-invoice',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'readInvoice',
          type: 'ai' as const,
          operator: 'extract' as const,
          props: {
            prompt: 'Read this supplier invoice',
            input: '{{trigger.data.text}}',
            schema: INVOICE_SCHEMA,
          },
        },
        respondWithStepOutput('{{steps.readInvoice.result}}'),
      ],
    },
  ],
}

const INVOICE_TEXT = 'Bois et Cadres, invoice 2026-311, total due 1,240.50 euros.'

/** Claude's compatible endpoint, for a request whose `response_format` is not strict. */
const strictFieldRequired = {
  status: 400,
  body: {
    error: {
      code: 'invalid_request_error',
      message: 'response_format.json_schema.strict: Field required',
      type: 'invalid_request_error',
      param: null,
    },
  },
}

/**
 * What strict mode answers to `INVOICE_SCHEMA`: Claude takes neither an open
 * object nor `minimum`, so a request that is strict and unchanged is refused too.
 */
const strictSchemaRefused = {
  status: 400,
  body: {
    error: {
      code: 'invalid_request_error',
      message:
        "response_format.json_schema.schema: For 'object' type, 'additionalProperties' must be explicitly set to false",
      type: 'invalid_request_error',
      param: null,
    },
  },
}

const isStrict = (format: unknown): boolean =>
  (format as { json_schema?: { strict?: unknown } }).json_schema?.strict === true

/** Claude, answering a question asked in words with a fenced JSON object, as it may. */
const startClaude = () =>
  startChatCompletionsProvider<ReceivedChatRequest>({
    model: 'claude-sonnet-5-6',
    usage: { prompt_tokens: 120, completion_tokens: 40, total_tokens: 160 },
    reply: ({ response_format: format }) => {
      if (format === undefined) return textReply(`\`\`\`json\n${JSON.stringify(INVOICE)}\n\`\`\``)
      return isStrict(format) ? strictSchemaRefused : strictFieldRequired
    },
  })

test.describe('US-AUTOMATIONS-ACTIONS-AI-EXTRACT: AI Structured Data Extraction', () => {
  test(
    'APP-AUTOMATION-ACTION-AI-EXTRACT-001: AI extract action returns structured data matching the provided schema',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: A deterministic JSON extraction is seeded for the pattern
      await ai.seedResponse(EXTRACTION_PATTERN, JSON.stringify(SEEDED_CONTACT))

      // AND: An automation with an AI extract action configured with a real JSON Schema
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
            name: 'extract-contact',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'extractContactInfo',
                type: 'ai',
                operator: 'extract',
                props: {
                  prompt: 'Extract contact information from this email',
                  input: '{{trigger.data.emailBody}}',
                  schema: CONTACT_SCHEMA,
                  connection: 'my-openai',
                },
              },
              respondWithStepOutput('{{steps.extractContactInfo.result}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A webhook triggers with an email body containing contact details
      const emailBody =
        'Hi, I am Jane Doe from Acme Corp. Reach me at jane@acme.example or 555-0123.'
      const response = await request.post('/api/automations/extract-contact/webhook', {
        data: { emailBody },
      })

      // THEN: The extracted data matches the seeded JSON Schema-conformant object
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output).toEqual(SEEDED_CONTACT)
      // Required properties are present
      expect(body.output.name).toBe('Jane Doe')
      expect(body.output.email).toBe('jane@acme.example')

      // AND: The provider request body contained a `response_format` constraint
      // built from the supplied JSON Schema (OpenAI structured-output contract)
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      const responseFormat = req?.body.response_format as
        { type?: string; json_schema?: { schema?: unknown } } | undefined
      expect(responseFormat).toBeDefined()
      expect(responseFormat?.type).toBe('json_schema')
      expect(responseFormat?.json_schema?.schema).toEqual(CONTACT_SCHEMA)

      // AND: The interpolated input reached the provider in the messages payload
      const allContent = (req?.messages ?? []).map((m) => m.content).join('\n')
      expect(allContent).toContain(emailBody)
      expect(allContent).not.toContain('{{trigger.data.emailBody}}')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-EXTRACT-002: the structured-output constraint names its schema, so a provider that requires the name (Mistral) returns the extracted object',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: The Mistral route is seeded with a JSON contact for the prompt
      await ai.seedResponse(EXTRACTION_PATTERN, JSON.stringify(SEEDED_CONTACT))

      // AND: The server talks to Mistral (AI_PROVIDER=mistral, Mistral endpoint)
      // with an extract step that constrains the reply to a JSON Schema
      await startServerWithSchema(
        {
          name: 'mistral-extract-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'extract-contact',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'extractContactInfo',
                  type: 'ai',
                  operator: 'extract',
                  props: {
                    prompt: 'Extract contact information from this email',
                    input: '{{trigger.data.emailBody}}',
                    schema: CONTACT_SCHEMA,
                  },
                },
                respondWithStepOutput('{{steps.extractContactInfo.result}}'),
              ],
            },
          ],
        },
        { env: ai.getEnv({ provider: 'mistral' }) }
      )
      await createAuthenticatedAdmin()

      // WHEN: A webhook fires the extraction on an email body
      const response = await request.post('/api/automations/extract-contact/webhook', {
        data: {
          emailBody: 'Hi, I am Jane Doe from Acme Corp. Reach me at jane@acme.example or 555-0123.',
        },
      })

      // THEN: The step completes with the extracted object, not a provider error
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.error).toBeUndefined()
      expect(body.output).toEqual(SEEDED_CONTACT)

      // AND: The request that reached Mistral named the schema beside it — a
      // stable, non-empty identifier, the same one on every call — and still
      // carried the caller's schema unchanged
      const req = await ai.getLastRequest()
      expect(req?.provider).toBe('mistral')
      const responseFormat = req?.body.response_format as
        { type?: string; json_schema?: { name?: unknown; schema?: unknown } } | undefined
      expect(responseFormat?.type).toBe('json_schema')
      expect(typeof responseFormat?.json_schema?.name).toBe('string')
      expect(responseFormat?.json_schema?.name).toMatch(/^[a-zA-Z0-9_-]{1,64}$/)
      expect(responseFormat?.json_schema?.schema).toEqual(CONTACT_SCHEMA)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-EXTRACT-003: an extract step asks the provider with temperature 0 and room for the answer up to AI_MAX_TOKENS',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: a contact form reader extracting four properties
      await ai.seedResponse(EXTRACTION_PATTERN, JSON.stringify(SEEDED_CONTACT))
      await startServerWithSchema({
        name: 'contact-desk',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'read-contact',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'readContact',
                type: 'ai',
                operator: 'extract',
                props: {
                  prompt: 'Extract contact information from this email',
                  input: '{{trigger.data.emailBody}}',
                  schema: CONTACT_SCHEMA,
                },
              },
              respondWithStepOutput('{{steps.readContact.result}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: an email arrives
      const response = await request.post('/api/automations/read-contact/webhook', {
        data: { emailBody: 'Jane Doe, Acme Corp, jane@acme.example, 555-0123.' },
      })

      // THEN: the contact is extracted
      expect(response.status()).toBe(200)
      expect((await response.json()).output).toEqual(SEEDED_CONTACT)

      // AND: the provider was asked deterministically, with the default limit of an answer
      const req = await ai.getLastRequest()
      expect(req?.temperature).toBe(0)
      expect(req?.body.max_completion_tokens).toBe(12_288)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-EXTRACT-004: an extract step on Claude returns the object, for a schema Claude refuses as a strict constraint',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an accounts desk on Claude, whose invoice schema is open and gives
      // the total a lowest value
      const claude = await startClaude()
      try {
        await startServerWithSchema(invoiceDesk, {
          useAi: false,
          env: {
            AI_PROVIDER: 'anthropic',
            AI_BASE_URL: claude.baseUrl,
            AI_API_KEY: 'test-anthropic-key',
          },
        })
        await createAuthenticatedAdmin()

        // WHEN: a supplier's invoice arrives
        const response = await request.post('/api/automations/read-invoice/webhook', {
          data: { text: INVOICE_TEXT },
        })

        // THEN: the invoice is read
        const answered = await response.text()
        expect(response.status(), answered).toBe(200)
        expect((JSON.parse(answered) as { output?: unknown }).output).toEqual(INVOICE)

        // AND: Claude was asked once, with the schema as the author wrote it
        const asked = claude.requests()
        expect(asked).toHaveLength(1)
        expect(JSON.stringify(asked[0]?.messages)).toContain(
          JSON.stringify(JSON.stringify(INVOICE_SCHEMA)).slice(1, -1)
        )
      } finally {
        await claude.close()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-EXTRACT-005: an extract step answered by a model that thinks first leaves it room for its answer, and returns the object',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the same desk on Mistral's default model, which spends 1,800 tokens
      // thinking inside the limit it is given before it writes the object
      const mistral = await startThinkingInsideLimitProvider({
        model: 'mistral-large-latest',
        thinkingTokens: 1800,
        answer: JSON.stringify(INVOICE),
      })
      try {
        await startServerWithSchema(invoiceDesk, {
          useAi: false,
          env: {
            AI_PROVIDER: 'mistral',
            AI_BASE_URL: mistral.baseUrl,
            AI_API_KEY: 'test-mistral-key',
          },
        })
        await createAuthenticatedAdmin()

        // WHEN: a supplier's invoice arrives
        const response = await request.post('/api/automations/read-invoice/webhook', {
          data: { text: INVOICE_TEXT },
        })

        // THEN: the invoice is read
        const answered = await response.text()
        expect(response.status(), answered).toBe(200)
        expect((JSON.parse(answered) as { output?: unknown }).output).toEqual(INVOICE)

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

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-AI-EXTRACT-REGRESSION: user can complete full AI extract workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      test.setTimeout(120_000)

      await ai.seedResponse('Extract contact information', JSON.stringify(SEEDED_CONTACT))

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
            name: 'extract-contact',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'extractContactInfo',
                type: 'ai',
                operator: 'extract',
                props: {
                  prompt: 'Extract contact information',
                  input: '{{trigger.data.emailBody}}',
                  schema: CONTACT_SCHEMA,
                  connection: 'my-openai',
                },
              },
              respondWithStepOutput('{{steps.extractContactInfo.result}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-AI-EXTRACT-001: returns structured data matching the provided schema', async () => {
        const response = await request.post('/api/automations/extract-contact/webhook', {
          data: { emailBody: 'Jane Doe, jane@acme.example, 555-0123, Acme Corp' },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output).toEqual(SEEDED_CONTACT)

        const req = await ai.getLastRequest()
        const responseFormat = req?.body.response_format as
          { type?: string; json_schema?: { schema?: unknown } } | undefined
        expect(responseFormat?.type).toBe('json_schema')
        expect(responseFormat?.json_schema?.schema).toEqual(CONTACT_SCHEMA)
      })

      await test.step('APP-AUTOMATION-ACTION-AI-EXTRACT-003: an extract step asks the provider with temperature 0 and room for the answer up to AI_MAX_TOKENS', async () => {
        const response = await request.post('/api/automations/extract-contact/webhook', {
          data: { emailBody: 'Jane Doe, Acme Corp, jane@acme.example, 555-0123.' },
        })
        expect(response.status()).toBe(200)
        expect((await response.json()).output).toEqual(SEEDED_CONTACT)

        const req = await ai.getLastRequest()
        expect(req?.temperature).toBe(0)
        expect(req?.body.max_completion_tokens).toBe(12_288)
      })

      // ── Story 2: APP-AUTOMATION-ACTION-AI-EXTRACT-REGRESSION-2
      {
        await test.step('APP-AUTOMATION-ACTION-AI-EXTRACT-REGRESSION-2: an extraction against Mistral names its schema and returns the object', async () => {
          await ai.reset()

          // GIVEN: The Mistral route is seeded and the server talks to Mistral
          await ai.seedResponse('Extract contact information', JSON.stringify(SEEDED_CONTACT))
          await startServerWithSchema(
            {
              name: 'mistral-extract-regression-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              automations: [
                {
                  name: 'extract-contact',
                  trigger: { type: 'webhook', method: 'POST' },
                  actions: [
                    {
                      name: 'extractContactInfo',
                      type: 'ai',
                      operator: 'extract',
                      props: {
                        prompt: 'Extract contact information',
                        input: '{{trigger.data.emailBody}}',
                        schema: CONTACT_SCHEMA,
                      },
                    },
                    respondWithStepOutput('{{steps.extractContactInfo.result}}'),
                  ],
                },
              ],
            },
            { freshDatabase: true, env: ai.getEnv({ provider: 'mistral' }) }
          )
          await createAuthenticatedAdmin()
        })

        await test.step('APP-AUTOMATION-ACTION-AI-EXTRACT-002: names the schema so Mistral returns the extracted object', async () => {
          const response = await request.post('/api/automations/extract-contact/webhook', {
            data: { emailBody: 'Jane Doe, jane@acme.example, 555-0123, Acme Corp' },
          })
          expect(response.status()).toBe(200)
          const body = await response.json()
          expect(body.output).toEqual(SEEDED_CONTACT)

          const req = await ai.getLastRequest()
          const responseFormat = req?.body.response_format as
            { type?: string; json_schema?: { name?: unknown; schema?: unknown } } | undefined
          expect(responseFormat?.json_schema?.name).toMatch(/^[a-zA-Z0-9_-]{1,64}$/)
          expect(responseFormat?.json_schema?.schema).toEqual(CONTACT_SCHEMA)
        })
      }

      // Two reboots on the invoice desk: Claude, then a model that thinks first.
      await test.step('APP-AUTOMATION-ACTION-AI-EXTRACT-004: Claude returns the object for a schema it refuses as a strict constraint', async () => {
        const claude = await startClaude()
        try {
          await startServerWithSchema(invoiceDesk, {
            useAi: false,
            freshDatabase: true,
            env: {
              AI_PROVIDER: 'anthropic',
              AI_BASE_URL: claude.baseUrl,
              AI_API_KEY: 'test-anthropic-key',
            },
          })
          await createAuthenticatedAdmin()
          const response = await request.post('/api/automations/read-invoice/webhook', {
            data: { text: INVOICE_TEXT },
          })
          expect(response.status(), await response.text()).toBe(200)
          expect((await response.json()).output).toEqual(INVOICE)
          expect(claude.requests()).toHaveLength(1)
          expect(JSON.stringify(claude.requests()[0]?.messages)).toContain(
            JSON.stringify(JSON.stringify(INVOICE_SCHEMA)).slice(1, -1)
          )
        } finally {
          await claude.close()
        }
      })

      await test.step('APP-AUTOMATION-ACTION-AI-EXTRACT-005: a model that thinks first has room for its answer', async () => {
        const mistral = await startThinkingInsideLimitProvider({
          model: 'mistral-large-latest',
          thinkingTokens: 1800,
          answer: JSON.stringify(INVOICE),
        })
        try {
          await startServerWithSchema(invoiceDesk, {
            useAi: false,
            freshDatabase: true,
            env: {
              AI_PROVIDER: 'mistral',
              AI_BASE_URL: mistral.baseUrl,
              AI_API_KEY: 'test-mistral-key',
            },
          })
          await createAuthenticatedAdmin()
          const response = await request.post('/api/automations/read-invoice/webhook', {
            data: { text: INVOICE_TEXT },
          })
          expect(response.status(), await response.text()).toBe(200)
          expect((await response.json()).output).toEqual(INVOICE)
          expect(mistral.requests()).toHaveLength(1)
          expect(mistral.requests()[0]).toMatchObject({ temperature: 0 })
          expect(answerLimitOf(mistral.requests()[0])).toBe(12_288)
        } finally {
          await mistral.close()
        }
      })
    }
  )
})
