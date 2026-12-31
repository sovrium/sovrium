/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Model Selection Guide
 *
 * Source: docs/user-stories/as-developer/ai/configuration.md
 *
 * Validates that the operator's AI_MODEL is the one model every AI field and
 * every agent calls: the config names no model of its own.
 */

test.describe('US-AI-CONFIGURATION-011: Model Selection Guide', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-CONFIG-048: GIVEN no model override on a field/agent/action, WHEN AI is invoked, THEN the global AI_MODEL default is used',
    { tag: ['@spec', '@domain:ai'] },
    async ({ ai, startServerWithSchema, executeQuery }) => {
      // GIVEN: AI configured with AI_MODEL=claude-sonnet-4-5 (global default)
      // A table with an AI field that does NOT specify a model override
      await startServerWithSchema(
        {
          name: 'model-global-default-app',
          tables: [
            {
              id: 1,
              name: 'articles',
              fields: [
                { id: 1, name: 'content', type: 'long-text' },
                {
                  id: 2,
                  name: 'summary',
                  type: 'ai-summary',
                  sourceFields: ['content'],
                  computeOn: 'both',
                  // No model override — should use global AI_MODEL
                },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        },
        { env: { AI_MODEL: 'claude-sonnet-4-5' } }
      )

      await ai.seedResponse('summarize', 'Global model summary.')

      // WHEN: The AI field is computed
      await executeQuery(
        "INSERT INTO articles (content) VALUES ('A detailed analysis of microservices architecture patterns in enterprise systems.') RETURNING id"
      )

      // THEN: The AI call uses the global default model
      const requests = await ai.waitForChatRequest()
      expect(requests.length).toBeGreaterThan(0)
      const lastRequest = requests[requests.length - 1]
      expect(lastRequest?.body.model).toBe('claude-sonnet-4-5')
    }
  )

  test(
    'APP-AI-CONFIG-049: GIVEN two agents, WHEN each executes, THEN both call the model the operator sets in AI_MODEL',
    { tag: ['@spec', '@domain:ai'] },
    async ({ ai, startServerWithSchema, createAuthenticatedMember, request }) => {
      // GIVEN: AI_MODEL=claude-sonnet-4-5, and two agents that name no model
      await startServerWithSchema(
        {
          name: 'agent-model-override-app',
          // Agents operate under auth roles — app.auth is required to declare agents.
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          agents: [
            {
              name: 'support-agent',
              role: 'member',
              systemPrompt:
                'You are a premium support agent that resolves complex customer issues.',
            },
            {
              name: 'triage-bot',
              role: 'member',
              systemPrompt: 'You classify incoming tickets by priority.',
            },
          ],
        },
        { env: { AI_MODEL: 'claude-sonnet-4-5' } }
      )

      // Invoking an agent needs a session (APP-AI-AGENT-PERMS-017); the subject
      // here is which model each agent calls, not who may call.
      await createAuthenticatedMember({ email: 'member@example.com' })
      await ai.seedResponse('support', 'I can help you with that issue.')
      await ai.seedResponse('triage', 'Priority: high')

      // WHEN: The support-agent is invoked
      const supportResponse = await request.post('/api/ai/agents/support-agent/chat', {
        data: { message: 'My account is locked and I need urgent support.' },
      })

      // THEN: The support-agent calls the operator's AI_MODEL
      expect(supportResponse.status()).toBe(200)
      const chatRequests = await ai.getChatRequests()
      const supportRequest = chatRequests.find((r) =>
        r.body.messages?.some((m) => m.content?.includes('urgent support'))
      )
      expect(supportRequest?.body.model).toBe('claude-sonnet-4-5')

      // WHEN: The triage-bot is invoked
      const triageResponse = await request.post('/api/ai/agents/triage-bot/chat', {
        data: { message: 'I need to triage this: server is down.' },
      })

      // THEN: The triage-bot calls the same model
      expect(triageResponse.status()).toBe(200)
      const allRequests = await ai.getChatRequests()
      const triageRequest = allRequests.find((r) =>
        r.body.messages?.some((m) => m.content?.includes('server is down'))
      )
      expect(triageRequest?.body.model).toBe('claude-sonnet-4-5')
    }
  )

  test(
    'APP-AI-CONFIG-050: GIVEN two AI fields on one table, WHEN both compute, THEN both call the model the operator sets in AI_MODEL',
    { tag: ['@spec', '@domain:ai'] },
    async ({ ai, startServerWithSchema, executeQuery }) => {
      // GIVEN: AI_MODEL=claude-sonnet-4-5, and a tag field and a summary field
      // that name no model
      await startServerWithSchema(
        {
          name: 'field-model-override-app',
          tables: [
            {
              id: 1,
              name: 'tickets',
              fields: [
                { id: 1, name: 'description', type: 'long-text' },
                {
                  id: 2,
                  name: 'category',
                  type: 'ai-tag',
                  sourceFields: ['description'],
                  tags: ['bug', 'feature', 'question', 'documentation'],
                  computeOn: 'both',
                },
                {
                  id: 3,
                  name: 'detailed_analysis',
                  type: 'ai-summary',
                  sourceFields: ['description'],
                  computeOn: 'both',
                },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        },
        { env: { AI_MODEL: 'claude-sonnet-4-5' } }
      )

      await ai.seedResponse('classification', 'bug')
      await ai.seedResponse('summarize', 'Login crash analysis.')

      // WHEN: Both AI fields are computed for the same record
      await executeQuery(
        "INSERT INTO tickets (description) VALUES ('The login page crashes when entering special characters in the password field. Steps to reproduce: go to /login, enter $$$ in password, click submit.') RETURNING id"
      )

      // THEN: Both fields asked the provider, each on the operator's AI_MODEL
      const requests = await ai.waitForChatRequest({ minCount: 2 })
      expect(requests.length).toBeGreaterThanOrEqual(2)
      expect(requests.map((r) => r.body.model)).toEqual(requests.map(() => 'claude-sonnet-4-5'))
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    "APP-AI-CONFIG-MODEL-SELECTION-REGRESSION: every AI field and agent calls the operator's AI_MODEL",
    { tag: ['@regression', '@domain:ai'] },
    async ({ ai, startServerWithSchema, executeQuery }) => {
      // GIVEN: Application with two AI fields, on the operator's AI_MODEL
      await startServerWithSchema(
        {
          name: 'model-selection-regression-app',
          tables: [
            {
              id: 1,
              name: 'tickets',
              fields: [
                { id: 1, name: 'description', type: 'long-text' },
                {
                  id: 2,
                  name: 'category',
                  type: 'ai-tag',
                  sourceFields: ['description'],
                  tags: ['bug', 'feature', 'question'],
                  computeOn: 'both',
                },
                {
                  id: 3,
                  name: 'summary',
                  type: 'ai-summary',
                  sourceFields: ['description'],
                  computeOn: 'both',
                },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        },
        { env: { AI_MODEL: 'claude-sonnet-4-5' } }
      )

      await test.step('APP-AI-CONFIG-048: Non-overridden field uses global model', async () => {
        await ai.seedResponse('summarize', 'Regression summary.')
        await ai.seedResponse('classification', 'bug')
        await executeQuery(
          "INSERT INTO tickets (description) VALUES ('Regression test: verify global model is used for summary field.') RETURNING id"
        )
        const requests = await ai.waitForChatRequest({ minCount: 2 })
        const summaryRequest = requests.find((r) => r.body.model === 'claude-sonnet-4-5')
        expect(summaryRequest).toBeDefined()
      })

      await test.step('APP-AI-CONFIG-049: agents call the same AI_MODEL', async () => {
        // The agent half of this criterion runs in its @spec; here every call
        // this app made so far went out on the one model the operator set.
        const requests = await ai.getChatRequests()
        expect(requests.length).toBeGreaterThan(0)
        expect(requests.every((r) => r.body.model === 'claude-sonnet-4-5')).toBe(true)
      })

      await test.step('APP-AI-CONFIG-050: every AI field calls AI_MODEL', async () => {
        const requests = await ai.getChatRequests()
        expect(requests.filter((r) => r.body.model !== 'claude-sonnet-4-5')).toEqual([])
      })
    }
  )
})
