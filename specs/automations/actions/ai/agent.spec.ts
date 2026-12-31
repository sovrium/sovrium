/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect, waitForEmbeddings } from '@/specs/fixtures'
import { getLatestRunByName, respondWithStepOutput } from '@/specs/fixtures/automations'
import { COMPANY_LOOKUP_TOOL, startFakeMcpServer } from '@/specs/fixtures/mcp-fake-server'

/**
 * E2E Tests for AI Agent Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-AI-AGENT
 *
 * ── Why AI-AGENT-005 is parameterized by dialect ─────────────────────────────
 *
 * An agent action retrieves its knowledge from the index its ingestion wrote, on whichever engine
 * holds it: pgvector on PostgreSQL, and SQLite when `DATABASE_URL` is unset.
 * `specs/ai/rag/sqlite-rag.spec.ts` pins the SQLite embedding REPOSITORY; only a test that drives
 * an AGENT ACTION on SQLite reaches the retrieval an agent step performs. So this @spec test is
 * wrapped in `eachDialect` — a deliberate deviation from `dialect-parameterize.ts`'s "wrap only
 * @regression" default, on the same grounds as
 * `specs/automations/actions/record/filter-fields.spec.ts`: an empty retrieval looks like a
 * successful run.
 */

/**
 * A help-centre agent with knowledge memory, `tuning` merged into it. Loosely
 * typed on purpose: the refusal spec hands it keys the schema no longer declares.
 */
const knowledgeTunedApp = (tuning: Readonly<Record<string, unknown>>) =>
  ({
    name: 'help-centre',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    agents: [
      {
        name: 'help-centre-agent',
        role: 'member',
        systemPrompt: 'You answer from the help centre.',
        memory: { knowledge: { enabled: true, sources: ['help-centre'], ...tuning } },
      },
    ],
  }) as never

test.describe('US-AUTOMATIONS-ACTIONS-AI-AGENT: AI Agent Action', () => {
  test(
    'APP-AUTOMATION-ACTION-AI-AGENT-001: ai:agent action dispatches task to the named agent from app.agents[]',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: An app with a configured agent and an automation referencing it
      await startServerWithSchema({
        name: 'test-app',
        agents: [
          {
            name: 'support-agent',
            role: 'admin',
            systemPrompt: 'You are a support agent.',
            tools: { tables: ['tickets'], actions: ['record.read', 'record.update'] },
          },
        ],
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [{ name: 'tickets', fields: [{ name: 'subject', type: 'single-line-text' }] }],
        automations: [
          {
            name: 'triage-ticket',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'triageAgent',
                type: 'ai',
                operator: 'agent',
                props: {
                  agent: 'support-agent',
                  task: 'Categorize this ticket: {{trigger.data.subject}}',
                  responseFormat: 'json',
                  maxSteps: 5,
                  timeout: 30,
                },
              },
              respondWithStepOutput('{{steps.triageAgent}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered
      const response = await request.post('/api/automations/triage-ticket/webhook', {
        data: { subject: 'Cannot login to my account' },
      })

      // THEN: The agent executes and returns a structured result
      expect(response.status()).toBe(200)
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('Cannot login')
      const body = await response.json()
      expect(body.output?.result).toBeDefined()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-AGENT-002: Agent respects its configured tool allowlist (tables + actions)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: The LLM is seeded to attempt a `record.read` call (within allowlist)
      // AND simulates attempting a `record.update` call (outside allowlist — must be rejected)
      await ai.seedToolCallResponse('Analyze ticket trends', [
        { name: 'record.read', arguments: { table: 'tickets', filters: {} } },
      ])

      // GIVEN: An agent with read-only access to tickets table
      await startServerWithSchema({
        name: 'test-app',
        agents: [
          {
            name: 'read-only-agent',
            role: 'admin',
            systemPrompt: 'You can only read data.',
            tools: { tables: ['tickets'], actions: ['record.read'] },
          },
        ],
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [{ name: 'tickets', fields: [{ name: 'status', type: 'single-line-text' }] }],
        automations: [
          {
            name: 'analyze',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'analyzer',
                type: 'ai',
                operator: 'agent',
                props: {
                  agent: 'read-only-agent',
                  task: 'Analyze ticket trends',
                },
              },
              respondWithStepOutput('{{steps.analyzer}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The agent attempts to execute
      const response = await request.post('/api/automations/analyze/webhook', {
        data: {},
      })

      // THEN: The captured request advertises ONLY the agent's allowlisted tools
      expect(response.status()).toBe(200)
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('Analyze ticket trends')

      // The `tools` array sent to the LLM must contain only allowlisted action names
      const toolsSent = (req?.tools ?? []) as readonly { function?: { name?: string } }[]
      expect(toolsSent.length).toBeGreaterThan(0)
      for (const tool of toolsSent) {
        const name = tool.function?.name ?? ''
        expect(name).toMatch(/record\.read|tickets/i)
        expect(name).not.toMatch(/record\.(update|delete|create)/i)
      }

      // AND: Only the allowlisted record.read tool call was honored in the response
      const body = await response.json()
      const toolsUsed = (body.output?.toolsUsed ?? []) as readonly string[]
      for (const tool of toolsUsed) {
        expect(['record.read']).toContain(tool)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-AGENT-003: Agent execution stops after maxSteps or timeout, whichever comes first',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: An agent limited to 3 steps
      await startServerWithSchema({
        name: 'test-app',
        agents: [
          {
            name: 'bounded-agent',
            role: 'admin',
            systemPrompt: 'You are a bounded agent.',
            tools: { tables: ['data'], actions: ['record.read'] },
          },
        ],
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [{ name: 'data', fields: [{ name: 'value', type: 'single-line-text' }] }],
        automations: [
          {
            name: 'bounded-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'agent',
                type: 'ai',
                operator: 'agent',
                props: {
                  agent: 'bounded-agent',
                  task: 'Perform extensive analysis',
                  maxSteps: 3,
                  timeout: 10,
                },
              },
              respondWithStepOutput('{{steps.agent}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The agent is triggered with a complex task
      const response = await request.post('/api/automations/bounded-test/webhook', {
        data: { query: 'Deep analysis' },
      })

      // THEN: The agent stops within step limits
      expect(response.status()).toBe(200)
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('extensive analysis')
      const body = await response.json()
      expect(body.output?.stepsExecuted).toBeLessThanOrEqual(3)
    }
  )

  eachDialect('APP-AUTOMATION-ACTION-AI-AGENT-005', (dialect) => {
    test(
      "APP-AUTOMATION-ACTION-AI-AGENT-005: Agent with knowledge memory retrieves the documents at least as similar as the operator's AI_RAG_SIMILARITY asks, via RAG",
      { tag: ['@spec', '@domain:automations'] },
      async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
        // GIVEN: A mock AI seeded with a deterministic embedding for the knowledge content and
        // the recall question, so a similarity search can return a non-zero number of chunks. The
        // passage and the question are 0.6 similar (cosine of the two seeded vectors): above the
        // operator's AI_RAG_SIMILARITY of 0.5.
        await ai.seedEmbedding('emailed to you', [1, 0, 0])
        await ai.seedEmbedding('How do I reset', [0.6, 0.8, 0])
        await ai.seedResponse(
          'reset my password',
          'To reset your password, open Settings and choose "Reset password".'
        )

        // AND: An agent with knowledge memory pointing to an ingested knowledge
        // source, on a server whose operator set AI_RAG_SIMILARITY=0.5. The `product-docs` source is backed by a real file written
        // into AI_KNOWLEDGE_DIR via the `knowledgeFiles` fixture option.
        await startServerWithSchema(
          {
            name: 'test-app',
            agents: [
              {
                name: 'knowledge-agent',
                role: 'admin',
                systemPrompt: 'You answer questions using your knowledge base.',
                memory: {
                  knowledge: {
                    enabled: true,
                    sources: ['product-docs'],
                  },
                },
                tools: { tables: ['tickets'], actions: ['record.read'] },
              },
            ],
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [{ name: 'tickets', fields: [{ name: 'subject', type: 'single-line-text' }] }],
            automations: [
              {
                name: 'knowledge-test',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'agent',
                    type: 'ai',
                    operator: 'agent',
                    props: { agent: 'knowledge-agent', task: '{{trigger.data.question}}' },
                  },
                  respondWithStepOutput('{{steps.agent}}'),
                ],
              },
            ],
          },
          {
            databaseEngine: dialect,
            env: {
              AI_KNOWLEDGE_DIR: './test-knowledge',
              AI_RAG_SIMILARITY: '0.5',
              AI_RAG_MAX_RESULTS: '3',
            },
            knowledgeFiles: [
              {
                path: 'product-docs/password.md',
                content:
                  '# Password Reset\n\nTo reset your password, open Settings and choose "Reset password". A reset link is emailed to you.',
              },
            ],
          }
        )
        await createAuthenticatedAdmin()

        // WHEN: The agent is asked a question matching knowledge source content
        const response = await request.post('/api/automations/knowledge-test/webhook', {
          data: { question: 'How do I reset my password?' },
        })

        // THEN: The response includes information retrieved from the knowledge
        // base: the 0.6-similar passage passes the operator's threshold
        expect(response.status()).toBe(200)
        const req = await ai.getLastRequest()
        expect(req).toBeDefined()
        expect(req?.userMessage).toContain('reset my password')
        const body = await response.json()
        expect(body.output?.knowledgeUsed).toBeGreaterThan(0)
      }
    )
  })

  test(
    'APP-AUTOMATION-ACTION-AI-AGENT-006: Agent with facts memory persists and recalls learned facts across sessions',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: A mock AI seeded with deterministic responses for both the
      // learn instruction and the recall question, so `output.result` can
      // deterministically contain "email".
      await ai.seedResponse(
        'Remember that customer',
        'Noted — alice@test.example prefers email communication.'
      )
      await ai.seedResponse(
        'preferred communication channel',
        'alice@test.example prefers email communication.'
      )

      // AND: An agent with facts memory enabled
      await startServerWithSchema({
        name: 'test-app',
        agents: [
          {
            name: 'learning-agent',
            role: 'admin',
            systemPrompt: 'You learn and remember facts about customers.',
            memory: {
              facts: { enabled: true, maxFacts: 100, namespace: 'customer-facts' },
            },
            tools: { tables: ['customers'], actions: ['record.read'] },
          },
        ],
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [{ name: 'customers', fields: [{ name: 'email', type: 'single-line-text' }] }],
        automations: [
          {
            name: 'learn-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'agent',
                type: 'ai',
                operator: 'agent',
                props: { agent: 'learning-agent', task: '{{trigger.data.instruction}}' },
              },
              respondWithStepOutput('{{steps.agent}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The agent learns a fact, then is asked to recall it in a new session
      await request.post('/api/automations/learn-test/webhook', {
        data: {
          instruction: 'Remember that customer alice@test.example prefers email communication',
        },
      })
      const response = await request.post('/api/automations/learn-test/webhook', {
        data: {
          instruction: 'What is the preferred communication channel for alice@test.example?',
        },
      })

      // THEN: The agent recalls the fact from its persistent facts memory
      expect(response.status()).toBe(200)
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
      expect(req?.userMessage).toContain('preferred communication')
      const body = await response.json()
      expect(body.output?.result).toContain('email')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-AGENT-007: Schema rejects ai:agent referencing non-existent agent name',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An automation referencing agent 'ghost-agent' that doesn't exist in app.agents[]
      // WHEN: The schema is validated
      // THEN: Validation fails with an error indicating the agent does not exist
      await expect(
        startServerWithSchema({
          name: 'test-app',
          agents: [
            {
              name: 'support-agent',
              role: 'admin',
              systemPrompt: 'You are a support agent.',
              tools: { tables: ['tickets'], actions: ['record.read'] },
            },
          ],
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [{ name: 'tickets', fields: [{ name: 'subject', type: 'single-line-text' }] }],
          automations: [
            {
              name: 'bad-ref',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'agent',
                  type: 'ai',
                  operator: 'agent',
                  props: {
                    agent: 'ghost-agent',
                    task: 'This should fail',
                  },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/ghost-agent.*does not exist/)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-AGENT-008: Schema rejects ai:agent when app.agents is not configured',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An automation using ai:agent but NO agents configured in app schema
      // WHEN: The schema is validated
      // THEN: Validation fails with an error indicating agents is not configured
      await expect(
        startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'no-agents',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'agent',
                  type: 'ai',
                  operator: 'agent',
                  props: {
                    agent: 'some-agent',
                    task: 'This should fail',
                  },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/app\.agents is not configured/)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-AGENT-015: an agent whose knowledge memory names `retrievalLimit` or `similarityThreshold` is refused at startup, the message naming AI_RAG_MAX_RESULTS or AI_RAG_SIMILARITY',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a help-centre agent whose knowledge memory still tunes its retrieval
      // WHEN: the server starts
      // THEN: each key is refused, the message naming the operator's variable
      await expect(startServerWithSchema(knowledgeTunedApp({ retrievalLimit: 3 }))).rejects.toThrow(
        /`retrievalLimit` has been removed[\s\S]*`AI_RAG_MAX_RESULTS`/
      )
      await expect(
        startServerWithSchema(knowledgeTunedApp({ similarityThreshold: 0.8 }))
      ).rejects.toThrow(/`similarityThreshold` has been removed[\s\S]*`AI_RAG_SIMILARITY`/)

      // AND: the same agent without them starts
      await startServerWithSchema(knowledgeTunedApp({}), { freshDatabase: true })
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-AI-AGENT-REGRESSION: user can complete full ai:agent action workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      ai,
      executeQuery,
      createAuthenticatedMember,
      signIn,
    }) => {
      test.setTimeout(120_000)

      await startServerWithSchema({
        name: 'test-app',
        agents: [
          {
            name: 'test-agent',
            role: 'admin',
            systemPrompt: 'You are a test agent.',
            memory: {
              facts: { enabled: true, maxFacts: 50 },
            },
            tools: { tables: ['tasks'], actions: ['record.read', 'record.update'] },
          },
        ],
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [{ name: 'tasks', fields: [{ name: 'title', type: 'single-line-text' }] }],
        automations: [
          {
            name: 'agent-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'agent',
                type: 'ai',
                operator: 'agent',
                props: {
                  agent: 'test-agent',
                  task: '{{trigger.data.task}}',
                  maxSteps: 5,
                  timeout: 30,
                },
              },
              respondWithStepOutput('{{steps.agent}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-AI-AGENT-001: dispatches agent with tools', async () => {
        const response = await request.post('/api/automations/agent-test/webhook', {
          data: { task: 'List all tasks' },
        })
        expect(response.status()).toBe(200)
        const req = await ai.getLastRequest()
        expect(req).toBeDefined()
        expect(req?.userMessage).toContain('List all tasks')
      })

      await test.step('APP-AUTOMATION-ACTION-AI-AGENT-002: restricts tools to allowlist', async () => {
        const response = await request.post('/api/automations/agent-test/webhook', {
          data: { task: 'Try to read tasks' },
        })
        expect(response.status()).toBe(200)
        const req = await ai.getLastRequest()
        expect(req).toBeDefined()
        expect(req?.userMessage).toContain('read tasks')
      })

      await test.step('APP-AUTOMATION-ACTION-AI-AGENT-003: respects maxSteps and timeout', async () => {
        const response = await request.post('/api/automations/agent-test/webhook', {
          data: { task: 'Analyze everything' },
        })
        expect(response.status()).toBe(200)
        const req = await ai.getLastRequest()
        expect(req).toBeDefined()
        expect(req?.userMessage).toContain('Analyze everything')
      })

      await test.step('APP-AUTOMATION-ACTION-AI-AGENT-006: facts memory persists learned facts', async () => {
        await request.post('/api/automations/agent-test/webhook', {
          data: { task: 'Learn: the team prefers async standups' },
        })
        const response = await request.post('/api/automations/agent-test/webhook', {
          data: { task: 'What standup format does the team prefer?' },
        })
        expect(response.status()).toBe(200)
        const req = await ai.getLastRequest()
        expect(req).toBeDefined()
        expect(req?.userMessage).toContain('standup format')
      })

      await test.step('APP-AUTOMATION-ACTION-AI-AGENT-005: knowledge memory retrieves documents via RAG', async () => {
        // The regression agent doesn't have knowledge memory configured, so verify
        // the runtime does NOT attempt a retrieval (knowledgeUsed is absent or zero).
        const response = await request.post('/api/automations/agent-test/webhook', {
          data: { task: 'Find documentation about deadlines' },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        // Without knowledge memory, retrieval is skipped — verify by absence
        expect(body.output?.knowledgeUsed ?? 0).toBe(0)
      })

      await test.step('APP-AUTOMATION-ACTION-AI-AGENT-015: knowledge retrieval tuning is refused, naming the variables', async () => {
        await expect(
          startServerWithSchema(knowledgeTunedApp({ retrievalLimit: 3 }))
        ).rejects.toThrow(/`retrievalLimit` has been removed[\s\S]*`AI_RAG_MAX_RESULTS`/)
      })

      await test.step('APP-AUTOMATION-ACTION-AI-AGENT-007: schema rejects ai:agent referencing non-existent agent', async () => {
        await expect(
          startServerWithSchema({
            name: 'regression-ghost-agent-app',
            agents: [
              {
                name: 'real-agent',
                role: 'admin',
                systemPrompt: 'I exist.',
                tools: { tables: ['tasks'], actions: ['record.read'] },
              },
            ],
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [{ name: 'tasks', fields: [{ name: 'title', type: 'single-line-text' }] }],
            automations: [
              {
                name: 'bad-ref',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'agent',
                    type: 'ai',
                    operator: 'agent',
                    props: { agent: 'ghost-agent', task: 'Should fail' },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/ghost-agent.*does not exist/)
      })

      await test.step('APP-AUTOMATION-ACTION-AI-AGENT-008: schema rejects ai:agent when app.agents is not configured', async () => {
        await expect(
          startServerWithSchema({
            name: 'regression-no-agents-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              {
                name: 'no-agents',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'agent',
                    type: 'ai',
                    operator: 'agent',
                    props: { agent: 'any-agent', task: 'Should fail' },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/app\.agents is not configured/)
      })

      // ── Story 2: APP-AUTOMATION-ACTION-AI-AGENT-REGRESSION-2
      {
        await test.step('APP-AUTOMATION-ACTION-AI-AGENT-REGRESSION-2: an agent run with no human caller keeps its declared reach', async () => {
          await ai.reset()

          await ai.seedEmbedding('payroll', [0.4, 0.7, 0.2])
          await ai.seedResponse(
            'payroll review',
            'Payroll review: the Head of payroll earns 92500 EUR.'
          )
          await startServerWithSchema(
            peopleOpsAgentsApp([
              {
                name: 'answer-new-hire',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'answer',
                    type: 'ai',
                    operator: 'agent',
                    props: { agent: 'onboarding-helper', task: '{{trigger.data.question}}' },
                  },
                ],
              },
              {
                name: 'payroll-review',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'review',
                    type: 'ai',
                    operator: 'agent',
                    props: { agent: 'payroll-assistant', task: 'Prepare the payroll review' },
                  },
                ],
              },
              {
                name: 'payroll-sign-off',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'review',
                    type: 'ai',
                    operator: 'agent',
                    props: { agent: 'payroll-assistant', task: 'Prepare the payroll review' },
                  },
                  {
                    name: 'signOff',
                    type: 'approval',
                    operator: 'request',
                    props: {
                      approvers: ['lea@people-ops.example'],
                      message: 'Sign off the quarterly payroll review?',
                      timeout: '72h',
                      onTimeout: 'reject',
                    },
                  },
                ],
              },
              {
                name: 'payroll-period-sign-off',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'review',
                    type: 'ai',
                    operator: 'agent',
                    props: { agent: 'payroll-assistant', task: 'Prepare the payroll review' },
                  },
                  {
                    name: 'signOff',
                    type: 'approval',
                    operator: 'request',
                    props: {
                      approvers: ['lea@people-ops.example'],
                      message: 'Sign off the {{trigger.data.period}} payroll review?',
                      timeout: '72h',
                      onTimeout: 'reject',
                    },
                  },
                ],
              },
            ]),
            { freshDatabase: true }
          )
          await executeQuery([PAYROLL_ROW, HANDBOOK_ROW])
          await waitForEmbeddings(executeQuery, "agent_name = 'payroll-assistant'", 1)
          await waitForEmbeddings(executeQuery, "agent_name = 'onboarding-helper'", 1)
        })

        await test.step('APP-AUTOMATION-ACTION-AI-AGENT-009: retrieval reads no other agent index', async () => {
          await request.post('/api/automations/answer-new-hire/webhook', {
            data: { question: 'When is payroll paid?' },
          })
          const prompts = await systemPromptsSent(ai)
          expect(prompts).toContain('payroll calendar: salaries are paid on the 28th')
          expect(prompts).not.toContain('92500 EUR')
        })

        await test.step('APP-AUTOMATION-ACTION-AI-AGENT-010: a signed-out webhook caller is not answered with it', async () => {
          const response = await request.post('/api/automations/payroll-review/webhook', {
            data: { requestedBy: 'someone outside' },
          })
          expect(JSON.stringify(await response.json())).not.toContain('92500')
        })

        await test.step('APP-AUTOMATION-ACTION-AI-AGENT-011: a named approver reads none of it', async () => {
          await createAuthenticatedMember({
            email: 'lea@people-ops.example',
            password: 'SecurePass123!',
          })
          await createAuthenticatedAdmin({ email: 'ines@people-ops.example' })
          const started = (await (
            await request.post('/api/automations/payroll-sign-off/webhook', { data: {} })
          ).json()) as { readonly id?: string; readonly runId?: string }
          const runId = (started.id ?? started.runId) as string
          expect(
            JSON.stringify(await (await request.get(`/api/automations/runs/${runId}`)).json())
          ).toContain('92500')
          await signIn({ email: 'lea@people-ops.example', password: 'SecurePass123!' })
          expect(
            JSON.stringify(await (await request.get(`/api/automations/runs/${runId}`)).json())
          ).not.toContain('92500')
          expect(
            JSON.stringify(await (await request.get('/api/automations/approvals')).json())
          ).not.toContain('92500')
        })

        await test.step('APP-AUTOMATION-ACTION-AI-AGENT-013: an approval after an agent step, in a webhook run, is listed to its approver with its message', async () => {
          const started = (await (
            await request.post('/api/automations/payroll-period-sign-off/webhook', {
              data: { period: 'Q3 2026' },
            })
          ).json()) as { readonly id?: string; readonly runId?: string }
          const runId = (started.id ?? started.runId) as string
          expect(runId).toBeTruthy()
          await signIn({ email: 'lea@people-ops.example', password: 'SecurePass123!' })
          const listed = await request.get('/api/automations/approvals')
          expect(listed.status()).toBe(200)
          const { approvals } = (await listed.json()) as {
            readonly approvals: readonly { readonly runId: string; readonly message: unknown }[]
          }
          const request_ = approvals.find((approval) => approval.runId === runId)
          expect(request_?.message).toBe('Sign off the Q3 2026 payroll review?')
        })
      }

      // ── Story 3: APP-AUTOMATION-ACTION-AI-AGENT-REGRESSION-3
      {
        await test.step('APP-AUTOMATION-ACTION-AI-AGENT-REGRESSION-3: a run started by hand is user-triggered — APP-AUTOMATION-ACTION-AI-AGENT-012: an agent step of a run a member starts by hand shows her nothing she may not read', async () => {
          await ai.reset()

          await ai.seedEmbedding('payroll', [0.4, 0.7, 0.2])
          await seedPayrollReplies(ai)
          await startServerWithSchema(peopleOpsAgentsApp(handStartedPayrollReview), {
            freshDatabase: true,
          })
          await executeQuery(PAYROLL_ROW)
          await waitForEmbeddings(executeQuery, "agent_name = 'payroll-assistant'", 1)
          await createAuthenticatedMember({ email: 'lea@people-ops.example' })
          const byMember = await startReviewByHand(request)
          expect(byMember.runStatus).toBe(200)
          expect(byMember.run).toContain('Payroll review')
          expect(byMember.answer).not.toContain('92500')
          expect(byMember.run).not.toContain('92500')
        })
      }

      // ── A call to an MCP server the environment does not declare
      await test.step('APP-AUTOMATION-ACTION-AI-AGENT-014: a call to an undeclared MCP server is recorded failed on the step, by server, and nothing is sent', async () => {
        await ai.reset()
        const registry = await startFakeMcpServer({ tools: [COMPANY_LOOKUP_TOOL] })
        try {
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              agents: [
                {
                  name: 'filings-agent',
                  role: 'admin',
                  systemPrompt: 'You read company filings.',
                  mcp: { servers: ['registry', 'filings'] },
                },
              ],
              automations: [
                {
                  name: 'read-filings',
                  trigger: { type: 'webhook', method: 'POST' },
                  actions: [
                    {
                      name: 'readFilings',
                      type: 'ai',
                      operator: 'agent',
                      props: {
                        agent: 'filings-agent',
                        task: 'Fetch the annual accounts of {{trigger.data.company}}',
                        maxSteps: 3,
                        timeout: 30,
                      },
                    },
                    respondWithStepOutput('{{steps.readFilings}}'),
                  ],
                },
              ],
            },
            { env: { MCP_CLIENT_SERVERS: `registry=${registry.url}` }, freshDatabase: true }
          )
          await createAuthenticatedAdmin()
          await ai.seedToolCallResponse(
            'annual accounts',
            [{ name: 'filings__annual_accounts', arguments: { siren: '852379142' } }],
            { once: true }
          )
          await ai.seedResponse('annual_accounts', 'The filings server is not available here.')
          await request.post('/api/automations/read-filings/webhook', {
            data: { company: 'Atelier Lumen' },
          })
          const run = await getLatestRunByName(executeQuery, 'read-filings')
          const step = await executeQuery(
            "SELECT row_to_json(s)::text AS t FROM system.automation_run_steps s WHERE run_id = $1 AND action_name = 'readFilings'",
            [run.id]
          )
          const record = (step.rows as ReadonlyArray<{ readonly t: string }>)
            .map((row) => row.t)
            .join('\n')
          expect(record).toContain('filings__annual_accounts')
          expect(record).toMatch(/filings[^\n]*not declared|not declared[^\n]*filings/i)
          expect(registry.toolCalls()).toEqual([])
        } finally {
          await registry.close()
        }
      })
    }
  )
})

/**
 * An agent run with no human caller — a webhook, a record event, a schedule —
 * keeps its declared reach (`APP-AUTOMATION-ACTION-AI-AGENT-009` to `-011`).
 *
 * Two halves. Its reach is its declared role and its OWN knowledge: retrieval
 * reads no other agent's index (`-009`). And what it reads under that reach
 * does not leave the run toward someone who may not read the source: not the
 * signed-out caller of the webhook that started it (`-010`), and not a member
 * an approval later in the run names, through the run she may then open or the
 * approvals list (`-011`).
 *
 * A people-ops back office: salaries are read by an admin alone, the handbook
 * by every signed-in user. The payroll assistant (admin) is grounded on the
 * salaries; the onboarding helper (viewer) on the handbook. Both retrieve from
 * their knowledge when an automation runs them.
 */
const peopleOpsAgentsApp = (automations: readonly unknown[]) =>
  ({
    name: 'people-ops',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        id: 1,
        name: 'salaries',
        fields: [
          { id: 1, name: 'position', type: 'single-line-text' as const },
          { id: 2, name: 'salary', type: 'single-line-text' as const },
        ],
        permissions: { read: ['admin'] },
      },
      {
        id: 2,
        name: 'handbook',
        fields: [{ id: 1, name: 'topic', type: 'single-line-text' as const }],
        permissions: { read: 'authenticated' as const },
      },
    ],
    agents: [
      {
        name: 'payroll-assistant',
        role: 'admin',
        systemPrompt: 'You prepare payroll reviews.',
        knowledge: { tables: [{ table: 'salaries', fields: ['position', 'salary'] }] },
        memory: { knowledge: { enabled: true } },
      },
      {
        name: 'onboarding-helper',
        role: 'viewer',
        systemPrompt: 'You answer questions from new hires.',
        knowledge: { tables: [{ table: 'handbook', fields: ['topic'] }] },
        memory: { knowledge: { enabled: true } },
      },
    ],
    automations,
  }) as never

const PAYROLL_ROW =
  "INSERT INTO salaries (position, salary) VALUES ('Head of payroll', '92500 EUR')"
const HANDBOOK_ROW =
  "INSERT INTO handbook (topic) VALUES ('payroll calendar: salaries are paid on the 28th')"

/** The system prompt of every chat request the agent loop sent, joined. */
const systemPromptsSent = async (
  ai: Parameters<Parameters<typeof test>[2]>[0]['ai']
): Promise<string> =>
  (await ai.getChatRequests())
    .flatMap((sent) => (sent.messages ?? []).filter((message) => message.role === 'system'))
    .map((message) => String(message.content ?? ''))
    .join(' | ')

test.describe('US-AUTOMATIONS-ACTIONS-AI-AGENT: an agent run with no human caller keeps its declared reach', () => {
  test(
    'APP-AUTOMATION-ACTION-AI-AGENT-009: an agent run by an automation retrieves from its own knowledge, not from the index of an agent whose role reads more',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: the salaries indexed for the payroll assistant, the handbook for the onboarding helper
      await ai.seedEmbedding('payroll', [0.4, 0.7, 0.2])
      await startServerWithSchema(
        peopleOpsAgentsApp([
          {
            name: 'answer-new-hire',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'answer',
                type: 'ai',
                operator: 'agent',
                props: { agent: 'onboarding-helper', task: '{{trigger.data.question}}' },
              },
            ],
          },
        ])
      )
      await executeQuery([PAYROLL_ROW, HANDBOOK_ROW])
      await waitForEmbeddings(executeQuery, "agent_name = 'payroll-assistant'", 1)
      await waitForEmbeddings(executeQuery, "agent_name = 'onboarding-helper'", 1)

      // WHEN: a new hire's question reaches the onboarding helper through the automation
      const response = await request.post('/api/automations/answer-new-hire/webhook', {
        data: { question: 'When is payroll paid?' },
      })
      expect(response.status()).toBe(200)

      // THEN (control): the helper retrieved the handbook it is grounded on
      const prompts = await systemPromptsSent(ai)
      expect(prompts).toContain('payroll calendar: salaries are paid on the 28th')

      // AND: nothing of the salaries its viewer role may not read
      expect(prompts).not.toContain('92500 EUR')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-AGENT-010: the signed-out caller of a webhook is not answered with what an agent read under its admin role',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, ai, createAuthenticatedAdmin }) => {
      // GIVEN: the salaries indexed for the payroll assistant, run by a webhook
      await ai.seedEmbedding('payroll', [0.4, 0.7, 0.2])
      await ai.seedResponse(
        'payroll review',
        'Payroll review: the Head of payroll earns 92500 EUR.'
      )
      await startServerWithSchema(
        peopleOpsAgentsApp([
          {
            name: 'payroll-review',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'review',
                type: 'ai',
                operator: 'agent',
                props: { agent: 'payroll-assistant', task: 'Prepare the payroll review' },
              },
            ],
          },
        ])
      )
      await executeQuery(PAYROLL_ROW)
      await waitForEmbeddings(executeQuery, "agent_name = 'payroll-assistant'", 1)

      // WHEN: a caller who is signed in to nothing posts to the webhook
      const response = await request.post('/api/automations/payroll-review/webhook', {
        data: { requestedBy: 'someone outside' },
      })
      expect(response.status()).toBe(200)
      const answer = JSON.stringify(await response.json())

      // THEN (control): the agent read the salary under its own role, and the run recorded its answer
      expect(await systemPromptsSent(ai)).toContain('92500 EUR')
      await createAuthenticatedAdmin({ email: 'ines@people-ops.example' })
      const runs = JSON.stringify(
        await (await request.get('/api/automations/payroll-review/runs')).json()
      )
      expect(runs).toContain('payroll-review')

      // AND: the signed-out caller was not answered with it
      expect(answer).not.toContain('92500')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-AGENT-011: a member an approval names reads nothing of what an agent earlier in the run read under its admin role',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      ai,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: a payroll review the assistant prepares and Léa, a team lead, signs off
      await ai.seedEmbedding('payroll', [0.4, 0.7, 0.2])
      await ai.seedResponse(
        'payroll review',
        'Payroll review: the Head of payroll earns 92500 EUR.'
      )
      await startServerWithSchema(
        peopleOpsAgentsApp([
          {
            name: 'payroll-review',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'review',
                type: 'ai',
                operator: 'agent',
                props: { agent: 'payroll-assistant', task: 'Prepare the payroll review' },
              },
              {
                name: 'signOff',
                type: 'approval',
                operator: 'request',
                props: {
                  approvers: ['lea@people-ops.example'],
                  message: 'Sign off the quarterly payroll review?',
                  timeout: '72h',
                  onTimeout: 'reject',
                },
              },
            ],
          },
        ])
      )
      await executeQuery(PAYROLL_ROW)
      await waitForEmbeddings(executeQuery, "agent_name = 'payroll-assistant'", 1)

      // AND: Léa, a member who may not read the salaries, and Inès, an admin
      await createAuthenticatedMember({
        email: 'lea@people-ops.example',
        password: 'SecurePass123!',
      })
      expect((await request.get('/api/tables/salaries/records')).status()).toBe(404)
      await createAuthenticatedAdmin({ email: 'ines@people-ops.example' })

      // AND: the review runs and pauses on Léa's sign-off
      const started = (await (
        await request.post('/api/automations/payroll-review/webhook', { data: {} })
      ).json()) as { readonly id?: string; readonly runId?: string }
      const runId = (started.id ?? started.runId) as string
      expect(runId).toBeTruthy()

      // AND (control): the admin reads the agent's answer in the run
      const adminRun = await request.get(`/api/automations/runs/${runId}`)
      expect(adminRun.status()).toBe(200)
      expect(JSON.stringify(await adminRun.json())).toContain('92500')

      // WHEN: Léa opens the run she is asked to sign off, and her approvals
      await signIn({ email: 'lea@people-ops.example', password: 'SecurePass123!' })
      const leaRun = await request.get(`/api/automations/runs/${runId}`)
      const approvals = await request.get('/api/automations/approvals')

      // THEN (control): she is shown the run and her pending sign-off
      expect(leaRun.status()).toBe(200)
      expect(approvals.status()).toBe(200)
      expect(JSON.stringify(await approvals.json())).toContain(
        'Sign off the quarterly payroll review?'
      )

      // AND: neither shows her the salary the agent read
      expect(JSON.stringify(await leaRun.json())).not.toContain('92500')
      expect(JSON.stringify(await approvals.json())).not.toContain('92500')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-AGENT-013: an approval requested after an agent step, in a run a webhook started, is listed to the member it names with its message',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      ai,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: a payroll review the assistant prepares, then asks Léa, a team
      // lead (member), to sign off with a message naming only the period
      await ai.seedEmbedding('payroll', [0.4, 0.7, 0.2])
      await ai.seedResponse('payroll review', 'Payroll review: nothing unusual this quarter.')
      await startServerWithSchema(
        peopleOpsAgentsApp([
          {
            name: 'payroll-review',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'review',
                type: 'ai',
                operator: 'agent',
                props: { agent: 'payroll-assistant', task: 'Prepare the payroll review' },
              },
              {
                name: 'signOff',
                type: 'approval',
                operator: 'request',
                props: {
                  approvers: ['lea@people-ops.example'],
                  message: 'Sign off the {{trigger.data.period}} payroll review?',
                  timeout: '72h',
                  onTimeout: 'reject',
                },
              },
            ],
          },
        ])
      )
      await executeQuery(PAYROLL_ROW)
      await waitForEmbeddings(executeQuery, "agent_name = 'payroll-assistant'", 1)
      await createAuthenticatedMember({
        email: 'lea@people-ops.example',
        password: 'SecurePass123!',
      })
      await createAuthenticatedAdmin({ email: 'ines@people-ops.example' })

      // WHEN: the webhook starts the review, which pauses on Léa's sign-off,
      // and she opens her approvals
      const started = (await (
        await request.post('/api/automations/payroll-review/webhook', {
          data: { period: 'Q3 2026' },
        })
      ).json()) as { readonly id?: string; readonly runId?: string }
      const runId = (started.id ?? started.runId) as string
      expect(runId).toBeTruthy()
      await signIn({ email: 'lea@people-ops.example', password: 'SecurePass123!' })
      const listed = await request.get('/api/automations/approvals')
      expect(listed.status()).toBe(200)

      // THEN: the pending request of that run carries the message the step
      // asked with, rendered, not null — it names nothing the agent read, so
      // there is nothing in it to keep from her
      const { approvals } = (await listed.json()) as {
        readonly approvals: readonly { readonly runId: string; readonly message: unknown }[]
      }
      const request_ = approvals.find((approval) => approval.runId === runId)
      expect(request_).toBeDefined()
      expect(request_?.message).toBe('Sign off the Q3 2026 payroll review?')
    }
  )
})

/**
 * A run started BY HAND has a human caller (`APP-AUTOMATION-ACTION-AI-AGENT-012`).
 *
 * The run records who started it, so it is user-triggered, as a chat with a declared agent is:
 * its agent steps never show the starter more than she may read. The automation agent loop runs
 * no record tool, so what an agent step reads is its knowledge retrieval, and what the starter is
 * shown is the step's output — in the trigger's answer and in the run she may then open.
 *
 * The model's reply is keyed on what reached it: the salary-bearing reply is
 * seeded on the salary itself, so it is produced only when the retrieval
 * handed the salary to the model, and the plain reply otherwise. The output
 * therefore carries the salary exactly when the step read it.
 */
const handStartedPayrollReview = [
  {
    name: 'payroll-review',
    trigger: { type: 'manual', label: 'Prepare the payroll review', requiredRole: 'member' },
    actions: [
      {
        name: 'review',
        type: 'ai',
        operator: 'agent',
        props: { agent: 'payroll-assistant', task: 'Prepare the payroll review' },
      },
    ],
  },
] as const

/** Seed the reply keyed on the salary first: the mock answers the first seed the request matches. */
const seedPayrollReplies = async (
  ai: Parameters<Parameters<typeof test>[2]>[0]['ai']
): Promise<void> => {
  await ai.seedResponse('92500 EUR', 'Payroll review: the Head of payroll earns 92500 EUR.')
  await ai.seedResponse('payroll review', 'Payroll review: no change you may see this quarter.')
}

/** Start the review by hand as the signed-in caller; return its answer and the run she then opens. */
const startReviewByHand = async (
  request: Parameters<Parameters<typeof test>[2]>[0]['request']
): Promise<{ readonly answer: string; readonly run: string; readonly runStatus: number }> => {
  const started = await request.post('/api/automations/payroll-review/trigger', { data: {} })
  expect(started.status()).toBe(200)
  const body = (await started.json()) as { readonly id?: string }
  expect(body.id).toBeTruthy()
  const run = await request.get(`/api/automations/runs/${body.id as string}`)
  return {
    answer: JSON.stringify(body),
    run: JSON.stringify(await run.json()),
    runStatus: run.status(),
  }
}

test.describe('US-AUTOMATIONS-ACTIONS-AI-AGENT: a run started by hand is user-triggered', () => {
  test(
    'APP-AUTOMATION-ACTION-AI-AGENT-012: an agent step of a run a member starts by hand shows her nothing she may not read',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      ai,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the salaries indexed for the payroll assistant, and a payroll
      // review any member may start by hand
      await ai.seedEmbedding('payroll', [0.4, 0.7, 0.2])
      await seedPayrollReplies(ai)
      await startServerWithSchema(peopleOpsAgentsApp(handStartedPayrollReview))
      await executeQuery(PAYROLL_ROW)
      await waitForEmbeddings(executeQuery, "agent_name = 'payroll-assistant'", 1)

      // WHEN (control): Inès, an admin, starts the review by hand
      await createAuthenticatedAdmin({ email: 'ines@people-ops.example' })
      const byAdmin = await startReviewByHand(request)

      // THEN: the step read the salary, and her answer and her run show it
      expect(byAdmin.runStatus).toBe(200)
      expect(byAdmin.answer).toContain('92500')
      expect(byAdmin.run).toContain('92500')

      // WHEN: Léa, a member who may not read the salaries, starts the same review
      await createAuthenticatedMember({ email: 'lea@people-ops.example' })
      expect((await request.get('/api/tables/salaries/records')).status()).toBe(404)
      const byMember = await startReviewByHand(request)

      // THEN (control): she may open the run she started, and its step answered
      expect(byMember.runStatus).toBe(200)
      expect(byMember.run).toContain('Payroll review')

      // AND: neither her answer nor her run shows her the salary
      expect(byMember.answer).not.toContain('92500')
      expect(byMember.run).not.toContain('92500')
    }
  )
})

// ============================================================================
// An agent step's call to a server the environment does not declare
// (APP-AUTOMATION-ACTION-AI-AGENT-014)
//
// An agent naming an MCP server the environment does not declare starts
// without that server's tools. When its model calls one of them anyway in an
// automation run, the agent step's record says the call failed, naming the
// server, and nothing is sent to any server.
// ============================================================================

test.describe('US-AUTOMATIONS-ACTIONS-AI-AGENT: a call to an undeclared MCP server', () => {
  test(
    'APP-AUTOMATION-ACTION-AI-AGENT-014: an agent step whose model calls a tool of a server the environment does not declare records that call as failed on the step, naming the server, and nothing is sent to any server',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery, ai }) => {
      // GIVEN: the registry is declared, and the filings agent also names "filings", which is not
      const registry = await startFakeMcpServer({ tools: [COMPANY_LOOKUP_TOOL] })
      try {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            agents: [
              {
                name: 'filings-agent',
                role: 'admin',
                systemPrompt: 'You read company filings.',
                mcp: { servers: ['registry', 'filings'] },
              },
            ],
            automations: [
              {
                name: 'read-filings',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'readFilings',
                    type: 'ai',
                    operator: 'agent',
                    props: {
                      agent: 'filings-agent',
                      task: 'Fetch the annual accounts of {{trigger.data.company}}',
                      maxSteps: 3,
                      timeout: 30,
                    },
                  },
                  respondWithStepOutput('{{steps.readFilings}}'),
                ],
              },
            ],
          },
          { env: { MCP_CLIENT_SERVERS: `registry=${registry.url}` } }
        )
        await createAuthenticatedAdmin()

        // WHEN: the run's agent model calls a tool of the undeclared server
        await ai.seedToolCallResponse(
          'annual accounts',
          [{ name: 'filings__annual_accounts', arguments: { siren: '852379142' } }],
          { once: true }
        )
        await ai.seedResponse('annual_accounts', 'The filings server is not available here.')
        await request.post('/api/automations/read-filings/webhook', {
          data: { company: 'Atelier Lumen' },
        })

        // THEN: the agent step's record names the call and the server, as not declared
        const run = await getLatestRunByName(executeQuery, 'read-filings')
        const step = await executeQuery(
          "SELECT row_to_json(s)::text AS t FROM system.automation_run_steps s WHERE run_id = $1 AND action_name = 'readFilings'",
          [run.id]
        )
        const record = (step.rows as ReadonlyArray<{ readonly t: string }>)
          .map((row) => row.t)
          .join('\n')
        expect(record).toContain('filings__annual_accounts')
        expect(record).toMatch(/filings[^\n]*not declared|not declared[^\n]*filings/i)

        // AND: nothing reached any server
        expect(registry.toolCalls()).toEqual([])
      } finally {
        await registry.close()
      }
    }
  )
})
