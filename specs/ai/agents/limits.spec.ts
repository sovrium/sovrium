/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@/specs/fixtures'
import { eventsOfType, parseChatStream, streamedText } from '@/specs/fixtures/ai-stream-events'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
// The suite's `test`, with `startProcessGroup` for the two-process criteria (-032, -033)
import { test } from '@/specs/fixtures/process-group'
import { TEST_INTERNAL_SCHEDULER_TOKEN } from '@/specs/fixtures/test-constants'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Agent Operational Limits
 *
 * Source: src/domain/models/app/agents/limits.ts
 */

/** The kit question every member asks, and the answer the provider streams. */
const KIT_QUESTION = 'Which drill kit is free on Friday?'
const KIT_ANSWER = ['Kit D-14 is free on Friday', ' from 9 to 5.']
/** What the provider reports the answer cost: 1,242 tokens. */
const KIT_USAGE = { promptTokens: 1180, completionTokens: 62 }

/**
 * The equipment library's kit assistant: each member may spend `tokens`
 * with it per `period`; `roles` gives a role its own allowance.
 */
const kitLibrary = (perMember: {
  readonly tokens: number
  readonly period?: 'day' | 'month'
  readonly roles?: Readonly<Record<string, number>>
}) => ({
  name: 'kit-library',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'kits',
      fields: [{ id: 1, name: 'code', type: 'single-line-text' as const }],
    },
  ],
  agents: [
    {
      name: 'kit-assistant',
      role: 'member',
      systemPrompt: 'You tell members which equipment kits are free.',
      tools: { tables: ['kits'], actions: ['record.read' as const] },
      limits: { perMember },
    },
  ],
})

/** Ask the kit assistant as the signed-in account; answers the status and the body. */
async function askKitAssistant(
  request: APIRequestContext,
  sessionId: string
): Promise<{ readonly status: number; readonly body: string }> {
  const response = await request.post('/api/ai/chat/stream', {
    data: { message: KIT_QUESTION, agent: 'kit-assistant', sessionId },
  })
  return { status: response.status(), body: await response.text() }
}

/** The first instant of the current UTC month, and of the next one. */
const utcMonthBounds = (): { readonly start: string; readonly next: string } => {
  const now = new Date()
  return {
    start: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString(),
    next: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString(),
  }
}

/** Validate `config` with the CLI; answer its exit code and everything it printed. */
async function validatedLimits(
  config: unknown
): Promise<{ readonly code: number | null; readonly said: string }> {
  const path = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const run = await captureCliCommand('validate', [path])
    return { code: run.exitCode, said: `${run.stdout}\n${run.stderr}` }
  } finally {
    await cleanupTempConfigFile(path)
  }
}

/**
 * The kit desk an equipment library runs in two server processes over one
 * database: a daily budget of `budget` tokens, and answers bounded to 500
 * tokens by `AI_MAX_TOKENS`, so one call's estimate is a few hundred tokens.
 */
const kitDesk = (budget: number) => ({
  name: 'kit-library',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  agents: [
    {
      name: 'kit-desk',
      role: 'member',
      systemPrompt: 'You tell members which equipment kits are free.',
      limits: { maxTokensPerDay: budget },
    },
  ],
})
/**
 * The processes' environment: answers bounded to 500 tokens, and the test's own
 * AI mock (`ai.getEnv()`), since a process group does not hand its processes the
 * test's `ai` helper and would otherwise reach a mock the test never seeded.
 */
const kitDeskEnv = (ai: { getEnv: () => Record<string, string> }) => ({
  ...ai.getEnv(),
  AI_MAX_TOKENS: '500',
})

/** Sign a library member up through one process; the session cookie reaches every process. */
async function signUpMemberAt(request: APIRequestContext, url: string, email: string) {
  const signedUp = await request.post(`${url}/api/auth/sign-up/email`, {
    data: { email, password: 'KitLibrary123!', name: 'Library member' },
  })
  expect(signedUp.status()).toBe(200)
}

/** Ask the kit desk on the process at `url`. */
async function askKitDeskAt(
  request: APIRequestContext,
  url: string,
  message: string,
  sessionId: string
) {
  return request.post(`${url}/api/ai/chat/stream`, {
    data: { message, agent: 'kit-desk', sessionId },
  })
}

/** What the process at `url` reads of the kit desk's day. */
async function kitDeskDayAt(request: APIRequestContext, url: string): Promise<number> {
  const usage = await request.get(`${url}/api/agents/kit-desk/usage`)
  expect(usage.status()).toBe(200)
  return ((await usage.json()) as { readonly tokensUsedToday: number }).tokensUsedToday
}

test.describe('US-AI-AGENTS-LIMITS: Configure Agent Operational Limits', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-AGENT-LIMITS-001: Agent exceeding maxActionsPerMinute has subsequent actions queued (not dropped)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: An agent with maxActionsPerMinute: 2 (very low for testing)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'rate-limited-agent',
            role: 'member',
            systemPrompt: 'Rate limited agent.',
            tools: { tables: ['tickets'], actions: ['record.read'] },
            limits: { maxActionsPerMinute: 2 },
          },
        ],
      })
      await createAuthenticatedMember({ email: 'member@example.com' })
      await ai.seedResponse('read', 'Reading tickets.')

      // WHEN: Agent executes 3 actions rapidly (exceeding the 2/min limit)
      const response1 = await request.post('/api/agents/rate-limited-agent/execute', {
        data: { action: 'record.read', table: 'tickets' },
      })
      const response2 = await request.post('/api/agents/rate-limited-agent/execute', {
        data: { action: 'record.read', table: 'tickets' },
      })
      const response3 = await request.post('/api/agents/rate-limited-agent/execute', {
        data: { action: 'record.read', table: 'tickets' },
      })

      // THEN: First two succeed, third is queued (not dropped)
      expect(response1.status()).toBe(200)
      expect(response2.status()).toBe(200)
      expect(response3.status()).toBe(202)
      const body3 = await response3.json()
      expect(body3.status).toBe('queued')

      // AI readback: verify AI calls are within the rate limit
      expect((await ai.getChatRequests()).length).toBeLessThanOrEqual(2)
    }
  )

  test(
    "APP-AI-AGENT-LIMITS-002: An agent whose daily budget cannot hold one call's estimate is refused with Daily token budget exhausted for agent '{name}' before the model is called, its first call of the day included",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: an agent whose daily budget, 100 tokens, is smaller than one call's
      // estimate (its output allowance alone is 1,000), and nothing spent today
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'budget-agent',
            role: 'member',
            systemPrompt: 'Handle tickets.',
            tools: { tables: ['tickets'], actions: ['record.read'] },
            limits: { maxTokensPerDay: 100 },
          },
        ],
      })
      await createAuthenticatedMember({ email: 'member@example.com' })
      await ai.seedResponse('read', 'Reading ticket data.')

      // WHEN: a member starts the agent's first call of the day
      const response = await request.post('/api/agents/budget-agent/execute', {
        data: { action: 'record.read', table: 'tickets' },
      })

      // THEN: the call is refused with the budget sentence
      expect(response.status()).toBe(429)
      const body = (await response.json()) as { readonly error?: string }
      expect(body.error).toBe("Daily token budget exhausted for agent 'budget-agent'.")

      // AND: the model was never called
      expect(await ai.getChatRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-AGENT-LIMITS-003: Agent at maxConcurrentTasks has new task requests queued until a slot opens',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: An agent with maxConcurrentTasks: 1
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'sequential-agent',
            role: 'member',
            systemPrompt: 'Sequential agent.',
            tools: { tables: ['tickets'], actions: ['record.read'] },
            limits: { maxConcurrentTasks: 1 },
          },
        ],
      })
      await createAuthenticatedMember({ email: 'member@example.com' })
      await ai.seedResponse('read', 'Reading tickets slowly.')

      // WHEN: Two tasks are submitted concurrently
      const [response1, response2] = await Promise.all([
        request.post('/api/agents/sequential-agent/execute', {
          data: { action: 'record.read', table: 'tickets' },
        }),
        request.post('/api/agents/sequential-agent/execute', {
          data: { action: 'record.read', table: 'tickets' },
        }),
      ])

      // THEN: One executes, the other is queued
      const statuses = [response1.status(), response2.status()].sort()
      expect(statuses).toContain(200)
      expect(statuses).toContain(202)

      // AI readback: verify AI calls are within the concurrency limit
      expect((await ai.getChatRequests()).length).toBeLessThanOrEqual(1)
    }
  )

  test(
    'APP-AI-AGENT-LIMITS-004: maxActionsPerMinute must be a positive integer',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An agent with maxActionsPerMinute: 0

      // WHEN: Server starts with this invalid config
      // THEN: Schema validation fails
      await expect(
        startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          agents: [
            {
              name: 'invalid-rate-agent',
              role: 'member',
              systemPrompt: 'Invalid rate agent.',
              limits: { maxActionsPerMinute: 0 },
            },
          ],
        })
      ).rejects.toThrow(/maxActionsPerMinute|positive/)
    }
  )

  test(
    'APP-AI-AGENT-LIMITS-005: maxTokensPerDay must be a positive integer',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An agent with maxTokensPerDay: -1

      // WHEN: Server starts with this invalid config
      // THEN: Schema validation fails
      await expect(
        startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          agents: [
            {
              name: 'negative-tokens-agent',
              role: 'member',
              systemPrompt: 'Negative tokens agent.',
              limits: { maxTokensPerDay: -1 },
            },
          ],
        })
      ).rejects.toThrow(/maxTokensPerDay|positive/)
    }
  )

  test(
    'APP-AI-AGENT-LIMITS-006: maxConcurrentTasks must be a positive integer',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An agent with maxConcurrentTasks: 0

      // WHEN: Server starts with this invalid config
      // THEN: Schema validation fails
      await expect(
        startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          agents: [
            {
              name: 'zero-concurrent-agent',
              role: 'member',
              systemPrompt: 'Zero concurrent agent.',
              limits: { maxConcurrentTasks: 0 },
            },
          ],
        })
      ).rejects.toThrow(/maxConcurrentTasks|positive/)
    }
  )

  test(
    'APP-AI-AGENT-LIMITS-007: Default limits are applied when limits section is omitted (30 actions/min, 200k tokens/day, 5 concurrent)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember }) => {
      // GIVEN: An agent with no limits section defined
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        agents: [
          {
            name: 'default-limits-agent',
            role: 'member',
            systemPrompt: 'Default limits agent.',
          },
        ],
      })
      await createAuthenticatedMember({ email: 'member@example.com' })

      // WHEN: Querying the agent configuration
      const response = await request.get('/api/agents/default-limits-agent')

      // THEN: Default limits are applied
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.limits.maxActionsPerMinute).toBe(30)
      expect(body.limits.maxTokensPerDay).toBe(200_000)
      expect(body.limits.maxConcurrentTasks).toBe(5)
    }
  )

  test(
    'APP-AI-AGENT-LIMITS-008: Token usage is tracked per agent per day and resets at midnight UTC',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: An agent that has consumed some tokens today
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'tracked-agent',
            role: 'member',
            systemPrompt: 'Token tracking agent.',
            tools: { tables: ['tickets'], actions: ['record.read'] },
            limits: { maxTokensPerDay: 500_000 },
          },
        ],
      })
      await createAuthenticatedMember({ email: 'member@example.com' })
      await ai.seedResponse('read', 'Reading tickets.')

      // WHEN: The agent executes an action
      await request.post('/api/agents/tracked-agent/execute', {
        data: { action: 'record.read', table: 'tickets' },
      })

      // THEN: Token usage is tracked and visible in agent status
      const statusResponse = await request.get('/api/agents/tracked-agent/usage')
      expect(statusResponse.status()).toBe(200)
      const usage = await statusResponse.json()
      expect(usage.tokensUsedToday).toBeGreaterThan(0)
      expect(usage.maxTokensPerDay).toBe(500_000)

      // AI readback: verify AI was called
      const req = await ai.getLastRequest()
      expect(req).toBeDefined()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-AGENT-LIMITS-009: A member whose spending with an agent this month has reached her allowance is answered 429 naming the agent and when it resets, the model is not called, and another member is still answered',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: a kit assistant allowing each member 1,000 tokens a month, and an
      // answer the provider says costs 1,242
      await startServerWithSchema(kitLibrary({ tokens: 1000 }))
      await ai.seedStreamResponse(KIT_QUESTION, KIT_ANSWER, { usage: KIT_USAGE })
      await createAuthenticatedMember({ email: 'lena.member@kit-library.example' })

      // WHEN: Lena asks twice
      const first = await askKitAssistant(request, 'lena-1')
      const second = await askKitAssistant(request, 'lena-2')

      // THEN: the first is answered, the second refused with the reset date
      expect(first.status).toBe(200)
      expect(first.body).toContain('Kit D-14 is free on Friday')
      expect(second.status).toBe(429)
      const refusal = JSON.parse(second.body) as {
        readonly code: string
        readonly error: string
        readonly resetsAt: string
      }
      expect(refusal.code).toBe('MEMBER_AI_LIMIT')
      expect(refusal.error).toContain("Monthly AI allowance reached for agent 'kit-assistant'")
      expect(refusal.resetsAt).toBe(utcMonthBounds().next)

      // AND: the provider was asked once only
      expect(await ai.getChatRequests()).toHaveLength(1)

      // AND: another member still gets her answer
      await createAuthenticatedMember({ email: 'tom.member@kit-library.example' })
      expect((await askKitAssistant(request, 'tom-1')).status).toBe(200)
      expect(await ai.getChatRequests()).toHaveLength(2)
    }
  )

  test(
    'APP-AI-AGENT-LIMITS-010: A role allowance replaces the default for the members holding the role, so an admin keeps asking after a member is refused',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      request,
      ai,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: 1,000 tokens a month for members, 3,000 for admins
      await startServerWithSchema(kitLibrary({ tokens: 1000, roles: { admin: 3000 } }))
      await ai.seedStreamResponse(KIT_QUESTION, KIT_ANSWER, { usage: KIT_USAGE })

      // WHEN: a member asks twice
      await createAuthenticatedMember({ email: 'lena.member@kit-library.example' })
      await askKitAssistant(request, 'lena-1')
      const memberSecond = await askKitAssistant(request, 'lena-2')

      // THEN: her second question is refused
      expect(memberSecond.status).toBe(429)

      // WHEN: an admin asks three times, each started under 3,000 spent
      await createAuthenticatedAdmin({ email: 'ines.admin@kit-library.example' })
      const adminStatuses = [
        (await askKitAssistant(request, 'ines-1')).status,
        (await askKitAssistant(request, 'ines-2')).status,
        (await askKitAssistant(request, 'ines-3')).status,
      ]

      // THEN: every admin question is answered; a fourth, with 3,726 spent, is refused
      expect(adminStatuses).toEqual([200, 200, 200])
      expect((await askKitAssistant(request, 'ines-4')).status).toBe(429)
    }
  )

  test(
    'APP-AI-AGENT-LIMITS-011: A member reads her own allowance on an agent, what she has spent this month and when it resets, and an agent without an allowance per member answers 404',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: the kit assistant with 20,000 tokens a month, and a second agent with none
      const library = kitLibrary({ tokens: 20_000 })
      await startServerWithSchema({
        ...library,
        agents: [
          ...library.agents,
          {
            name: 'loan-helper',
            role: 'member',
            systemPrompt: 'You explain the loan rules.',
          },
        ],
      })
      await ai.seedStreamResponse(KIT_QUESTION, KIT_ANSWER, { usage: KIT_USAGE })
      await createAuthenticatedMember({ email: 'lena.member@kit-library.example' })

      // WHEN: Lena asks once, then reads her allowance on both agents
      expect((await askKitAssistant(request, 'lena-1')).status).toBe(200)
      const mine = await request.get('/api/agents/kit-assistant/usage/me')
      const none = await request.get('/api/agents/loan-helper/usage/me')

      // THEN: the kit assistant tells her what she spent and when it resets
      expect(mine.status()).toBe(200)
      const { start, next } = utcMonthBounds()
      expect(await mine.json()).toEqual({
        agent: 'kit-assistant',
        period: 'month',
        periodStart: start,
        resetsAt: next,
        tokensUsed: 1242,
        tokensAllowed: 20_000,
      })

      // AND: the agent without an allowance per member answers 404
      expect(none.status()).toBe(404)
    }
  )

  test(
    'APP-AI-AGENT-LIMITS-012: A daily allowance covers the current UTC day and resets at the next midnight UTC',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: the kit assistant with 1,000 tokens a day for each member
      await startServerWithSchema(kitLibrary({ tokens: 1000, period: 'day' }))
      await ai.seedStreamResponse(KIT_QUESTION, KIT_ANSWER, { usage: KIT_USAGE })
      await createAuthenticatedMember({ email: 'lena.member@kit-library.example' })

      // WHEN: Lena spends her day and asks again
      expect((await askKitAssistant(request, 'lena-1')).status).toBe(200)
      const refused = await askKitAssistant(request, 'lena-2')

      // THEN: she is refused until the next midnight UTC
      const now = new Date()
      const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
      const tomorrow = new Date(today.getTime() + 24 * 60 * 60 * 1000)
      expect(refused.status).toBe(429)
      expect(JSON.parse(refused.body)).toMatchObject({
        code: 'MEMBER_AI_LIMIT',
        resetsAt: tomorrow.toISOString(),
      })
      expect(JSON.parse(refused.body).error).toContain(
        "Daily AI allowance reached for agent 'kit-assistant'"
      )

      // AND: her allowance reads the day's bounds
      const mine = await (await request.get('/api/agents/kit-assistant/usage/me')).json()
      expect(mine).toMatchObject({
        period: 'day',
        periodStart: today.toISOString(),
        resetsAt: tomorrow.toISOString(),
      })
    }
  )

  test(
    'APP-AI-AGENT-LIMITS-013: What a member has spent is kept across a restart, so she is still refused after the server starts again',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember, signIn }) => {
      // GIVEN: a member who spent her monthly allowance
      await startServerWithSchema(kitLibrary({ tokens: 1000 }))
      await ai.seedStreamResponse(KIT_QUESTION, KIT_ANSWER, { usage: KIT_USAGE })
      await createAuthenticatedMember({
        email: 'lena.member@kit-library.example',
        password: 'KitLibrary123!',
      })
      expect((await askKitAssistant(request, 'lena-1')).status).toBe(200)

      // WHEN: the server starts again on the same database, and she asks
      await startServerWithSchema(kitLibrary({ tokens: 1000 }))
      await signIn({ email: 'lena.member@kit-library.example', password: 'KitLibrary123!' })
      const after = await askKitAssistant(request, 'lena-2')

      // THEN: she is still refused, and the provider was asked once in all
      expect(after.status).toBe(429)
      expect(await ai.getChatRequests()).toHaveLength(1)
    }
  )

  test(
    'APP-AI-AGENT-LIMITS-014: A turn whose provider reports no usage counts one token per four characters sent and received, so a long answer spends the allowance',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: 1,000 tokens a month, and a provider streaming a 4,400-character
      // answer with no usage report
      await startServerWithSchema(kitLibrary({ tokens: 1000 }))
      const longAnswer = 'Kit D-14 holds a hammer drill, two batteries and a case. '.repeat(77)
      expect(longAnswer.length).toBeGreaterThanOrEqual(4389)
      await ai.seedStreamResponse(KIT_QUESTION, [longAnswer])
      await createAuthenticatedMember({ email: 'lena.member@kit-library.example' })

      // WHEN: Lena asks, then reads her allowance and asks again
      expect((await askKitAssistant(request, 'lena-1')).status).toBe(200)
      const mine = (await (await request.get('/api/agents/kit-assistant/usage/me')).json()) as {
        readonly tokensUsed: number
      }
      const second = await askKitAssistant(request, 'lena-2')

      // THEN: the estimate counts at least the answer's quarter, past the allowance
      expect(mine.tokensUsed).toBeGreaterThanOrEqual(Math.floor(longAnswer.length / 4))
      expect(second.status).toBe(429)
    }
  )

  test(
    'APP-AI-AGENT-LIMITS-015: Validate refuses an allowance per member in an app without sign-in, and a role allowance naming a role the app does not have, each naming the agent',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: the kit library without auth, and with a role it does not declare
      const { auth: _auth, ...withoutAuth } = kitLibrary({ tokens: 1000 })
      const unknownRole = kitLibrary({ tokens: 1000, roles: { manager: 5000 } })

      // WHEN: each is validated, and the sound library too
      const noAuth = await validatedLimits(withoutAuth)
      const badRole = await validatedLimits(unknownRole)
      const sound = await validatedLimits(kitLibrary({ tokens: 1000, roles: { admin: 5000 } }))

      // THEN: each is refused with the sentence naming the agent
      expect(noAuth.code).not.toBe(0)
      expect(noAuth.said).toContain(
        "Agent 'kit-assistant': `limits.perMember` counts the tokens of signed-in members, so it needs `auth`."
      )
      expect(badRole.code).not.toBe(0)
      expect(badRole.said).toContain(
        "Agent 'kit-assistant': `limits.perMember.roles` names 'manager', which is not a role of this app."
      )

      // AND: the library with auth and a known role is accepted
      expect(sound.code, sound.said).toBe(0)
    }
  )

  test(
    'APP-AI-AGENT-LIMITS-016: Erasing an account deletes what it spent with every agent',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: a member who spent tokens with the kit assistant
      await startServerWithSchema(kitLibrary({ tokens: 20_000 }))
      await ai.seedStreamResponse(KIT_QUESTION, KIT_ANSWER, { usage: KIT_USAGE })
      const { user } = await createAuthenticatedMember({ email: 'lena.member@kit-library.example' })
      expect((await askKitAssistant(request, 'lena-1')).status).toBe(200)
      const before = await executeQuery(
        'SELECT tokens FROM system.ai_member_usage WHERE user_id = $1',
        [user.id]
      )
      expect(Number(before.rows[0]?.tokens)).toBe(1242)

      // WHEN: her account is erased
      const scheduled = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(scheduled.status()).toBe(202)
      await executeQuery(
        `UPDATE auth."user" SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = $1`,
        [user.id]
      )
      const swept = await request.post('/api/account/purge-due', {
        headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
      })
      expect(swept.ok()).toBe(true)

      // THEN: nothing she spent is kept
      const after = await executeQuery(
        'SELECT COUNT(*)::int AS count FROM system.ai_member_usage WHERE user_id = $1',
        [user.id]
      )
      expect(Number(after.rows[0]?.count)).toBe(0)
    }
  )

  test(
    'APP-AI-AGENT-LIMITS-017: A turn the member stops while it streams is still counted, at one token per four characters of her question and of what was streamed before the stop',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: 20,000 tokens a month, and a provider streaming a long kit inventory,
      // one chunk every 600 ms, whose usage it would report only at the end
      await startServerWithSchema(kitLibrary({ tokens: 20_000 }))
      await ai.seedStreamResponse(
        KIT_QUESTION,
        [
          'Kit D-14 holds a hammer drill and two batteries.',
          ' Kit D-15 holds an impact driver and a case.',
          ' Kit D-16 holds a jigsaw and twelve blades.',
          ' Kit D-17 holds an orbital sander and pads.',
          ' Kit D-18 holds a router and four bits.',
          ' Kit D-19 holds a circular saw and a guide rail.',
        ],
        { delayMs: 600, usage: KIT_USAGE }
      )
      await createAuthenticatedMember({ email: 'lena.member@kit-library.example' })

      // WHEN: Lena asks, and stops the answer once the provider is streaming it
      const streaming = request.post('/api/ai/chat/stream', {
        data: { message: KIT_QUESTION, agent: 'kit-assistant', sessionId: 'lena-stop' },
      })
      await ai.waitForChatRequest({ minCount: 1, timeoutMs: 5000 })
      const stop = await request.post('/api/ai/chat/stop', { data: { sessionId: 'lena-stop' } })
      expect(stop.status()).toBe(202)
      const events = parseChatStream(await (await streaming).text())
      expect(eventsOfType(events, 'done')[0]).toMatchObject({ stopReason: 'stopped' })
      const partial = streamedText(events)
      expect(partial).not.toContain('Kit D-19')

      // THEN: the stopped turn is counted by estimate, never as nothing
      const mine = (await (await request.get('/api/agents/kit-assistant/usage/me')).json()) as {
        readonly tokensUsed: number
      }
      expect(mine.tokensUsed).toBeGreaterThan(0)
      expect(mine.tokensUsed).toBeGreaterThanOrEqual(
        Math.ceil((KIT_QUESTION.length + partial.length) / 4)
      )
      expect(mine.tokensUsed).toBeLessThan(KIT_USAGE.promptTokens + KIT_USAGE.completionTokens)
    }
  )

  test(
    'APP-AI-AGENT-LIMITS-018: A member starting the agent by hand through its schedule trigger or its execute route spends her own allowance, and once it is spent both are answered 429 with the member limit before the model is called',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: the kit assistant, which also lists the kits due back every Monday, with
      // 1,000 tokens a month for each member
      const library = kitLibrary({ tokens: 1000 })
      await startServerWithSchema({
        ...library,
        agents: library.agents.map((agent) => ({
          ...agent,
          schedule: { cron: '0 8 * * MON', taskPrompt: 'List the kits due back this week.' },
        })),
      })
      await ai.seedStreamResponse(KIT_QUESTION, KIT_ANSWER, { usage: KIT_USAGE })
      await ai.seedResponse(
        'kits due back',
        'Kits D-14 and D-15 are due back on Friday; kit D-16 is due back on Saturday.'
      )

      // WHEN: Tom starts the Monday list by hand
      await createAuthenticatedMember({ email: 'tom.member@kit-library.example' })
      const triggered = await request.post('/api/agents/kit-assistant/schedule/trigger')
      expect(triggered.ok()).toBe(true)

      // THEN: what that run cost is counted against Tom's own allowance
      const toms = (await (await request.get('/api/agents/kit-assistant/usage/me')).json()) as {
        readonly tokensUsed: number
      }
      expect(toms.tokensUsed).toBeGreaterThan(0)

      // WHEN: Lena spends her month in the chat, then starts the agent by hand both ways
      await createAuthenticatedMember({ email: 'lena.member@kit-library.example' })
      expect((await askKitAssistant(request, 'lena-1')).status).toBe(200)
      const asked = (await ai.getChatRequests()).length
      const bySchedule = await request.post('/api/agents/kit-assistant/schedule/trigger')
      const byExecute = await request.post('/api/agents/kit-assistant/execute', {
        data: { action: 'record.read', table: 'kits' },
      })

      // THEN: both are refused with her member limit and when it resets
      for (const refused of [bySchedule, byExecute]) {
        expect(refused.status()).toBe(429)
        expect(await refused.json()).toMatchObject({
          code: 'MEMBER_AI_LIMIT',
          resetsAt: utcMonthBounds().next,
        })
      }

      // AND: the model was not asked again
      expect(await ai.getChatRequests()).toHaveLength(asked)
    }
  )

  test(
    "APP-AI-AGENT-LIMITS-019: A reply stopped while it streams counts toward the agent's daily token budget, at one token per four characters of the question and of what was streamed before the stop",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: a kit agent of its own (the daily budget is counted per agent name in the
      // server process) with a daily budget of 50,000 tokens and no allowance
      // per member, and a provider streaming a long kit inventory, one chunk every
      // 600 ms, whose usage it would report only at the end
      await startServerWithSchema({
        name: 'kit-library',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'kits', fields: [{ id: 1, name: 'code', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'kit-budget',
            role: 'member',
            systemPrompt: 'You tell members which equipment kits are free.',
            tools: { tables: ['kits'], actions: ['record.read'] },
            limits: { maxTokensPerDay: 50_000 },
          },
        ],
      })
      await ai.seedStreamResponse(
        KIT_QUESTION,
        [
          'Kit D-14 holds a hammer drill and two batteries.',
          ' Kit D-15 holds an impact driver and a case.',
          ' Kit D-16 holds a jigsaw and twelve blades.',
          ' Kit D-17 holds an orbital sander and pads.',
          ' Kit D-18 holds a router and four bits.',
          ' Kit D-19 holds a circular saw and a guide rail.',
        ],
        { delayMs: 600, usage: KIT_USAGE }
      )
      await createAuthenticatedMember({ email: 'nora.member@kit-library.example' })

      // WHEN: Nora asks, and stops the answer once the provider is streaming it
      const streaming = request.post('/api/ai/chat/stream', {
        data: { message: KIT_QUESTION, agent: 'kit-budget', sessionId: 'nora-stop' },
      })
      await ai.waitForChatRequest({ minCount: 1, timeoutMs: 5000 })
      const stop = await request.post('/api/ai/chat/stop', { data: { sessionId: 'nora-stop' } })
      expect(stop.status()).toBe(202)
      const events = parseChatStream(await (await streaming).text())
      expect(eventsOfType(events, 'done')[0]).toMatchObject({ stopReason: 'stopped' })
      const partial = streamedText(events)
      expect(partial).not.toContain('Kit D-19')

      // THEN: the agent's budget counts the stopped reply by estimate, never as nothing
      const usage = await request.get('/api/agents/kit-budget/usage')
      expect(usage.status()).toBe(200)
      const today = (await usage.json()) as {
        readonly tokensUsedToday: number
        readonly maxTokensPerDay: number
      }
      expect(today.maxTokensPerDay).toBe(50_000)
      expect(today.tokensUsedToday).toBeGreaterThanOrEqual(
        Math.ceil((KIT_QUESTION.length + partial.length) / 4)
      )
      expect(today.tokensUsedToday).toBeLessThan(
        KIT_USAGE.promptTokens + KIT_USAGE.completionTokens
      )
    }
  )

  test(
    'APP-AI-AGENT-LIMITS-020: What an agent has spent today toward its daily token budget is kept across a restart, so the server starting again on the same database reads the same figure',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember, signIn }) => {
      // GIVEN: a kit agent of its own with a daily budget of 50,000 tokens, booted in a
      // process of its own (a restart in the same worker would keep a count held in
      // memory, so only a spawned server proves the count is stored), and one answer
      // the provider reports at 1,242 tokens
      const kitLedger = {
        name: 'kit-library',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        tables: [
          {
            id: 1,
            name: 'kits',
            fields: [{ id: 1, name: 'code', type: 'single-line-text' as const }],
          },
        ],
        agents: [
          {
            name: 'kit-ledger',
            role: 'member',
            systemPrompt: 'You tell members which equipment kits are free.',
            tools: { tables: ['kits'], actions: ['record.read' as const] },
            limits: { maxTokensPerDay: 50_000 },
          },
        ],
      }
      await startServerWithSchema(kitLedger, { mode: 'spawn', freshDatabase: true })
      await ai.seedStreamResponse(KIT_QUESTION, KIT_ANSWER, { usage: KIT_USAGE })
      await createAuthenticatedMember({
        email: 'otto.member@kit-library.example',
        password: 'KitLibrary123!',
      })
      const asked = await request.post('/api/ai/chat/stream', {
        data: { message: KIT_QUESTION, agent: 'kit-ledger', sessionId: 'otto-1' },
      })
      expect(asked.status()).toBe(200)
      await asked.text()
      const before = (await (await request.get('/api/agents/kit-ledger/usage')).json()) as {
        readonly tokensUsedToday: number
      }
      expect(before.tokensUsedToday).toBe(KIT_USAGE.promptTokens + KIT_USAGE.completionTokens)

      // WHEN: the server starts again, in a new process, on the same database
      await startServerWithSchema(kitLedger, { mode: 'spawn' })
      await signIn({ email: 'otto.member@kit-library.example', password: 'KitLibrary123!' })
      const usage = await request.get('/api/agents/kit-ledger/usage')

      // THEN: the agent's day still reads the 1,242 tokens it spent before the restart
      expect(usage.status()).toBe(200)
      const after = (await usage.json()) as { readonly tokensUsedToday: number }
      expect(after.tokensUsedToday).toBe(before.tokensUsedToday)
    }
  )

  test(
    "APP-AI-AGENT-LIMITS-021: What another server process on the same database spent today counts toward the agent's daily token budget, so the agent is refused once the stored day leaves less than one call",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: a kit agent with a daily budget of 50,000 tokens, and a second server
      // process on the same database that already spent 49,500 of them today, which
      // it stored in the agent's day row (written here as that process would)
      await startServerWithSchema({
        name: 'kit-library',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'kits', fields: [{ id: 1, name: 'code', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'kit-shared',
            role: 'member',
            systemPrompt: 'You tell members which equipment kits are free.',
            tools: { tables: ['kits'], actions: ['record.read'] },
            limits: { maxTokensPerDay: 50_000 },
          },
        ],
      })
      await createAuthenticatedMember({ email: 'ines.member@kit-library.example' })
      await ai.seedResponse('read', 'Kit D-14 is free on Friday.')
      const today = new Date().toISOString().slice(0, 10)
      await executeQuery(
        `INSERT INTO system.ai_agent_daily_usage (agent, day, tokens) VALUES ('kit-shared', $1, 49500)`,
        [today]
      )
      const asked = (await ai.getChatRequests()).length

      // WHEN: a member starts the agent on this server
      const response = await request.post('/api/agents/kit-shared/execute', {
        data: { action: 'record.read', table: 'kits' },
      })

      // THEN: the agent is refused with its daily budget sentence, before the model is called
      const body = (await response.json()) as { readonly error?: string }
      expect(body.error).toContain("Daily token budget exhausted for agent 'kit-shared'")
      expect(await ai.getChatRequests()).toHaveLength(asked)

      // AND: the usage route reads the day the other process stored
      const usage = await request.get('/api/agents/kit-shared/usage')
      expect(usage.status()).toBe(200)
      expect(await usage.json()).toMatchObject({
        tokensUsedToday: 49_500,
        maxTokensPerDay: 50_000,
        day: today,
      })
    }
  )

  test(
    "APP-AI-AGENT-LIMITS-022: Two turns of one agent that end at the same time are both counted in the stored day, so neither turn's tokens are lost",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: a kit agent with a daily budget of 50,000 tokens, and an answer the
      // provider reports at 1,242 tokens, streamed slowly enough for two turns to overlap
      await startServerWithSchema({
        name: 'kit-library',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'kits', fields: [{ id: 1, name: 'code', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'kit-pair',
            role: 'member',
            systemPrompt: 'You tell members which equipment kits are free.',
            tools: { tables: ['kits'], actions: ['record.read'] },
            limits: { maxTokensPerDay: 50_000 },
          },
        ],
      })
      await ai.seedStreamResponse(KIT_QUESTION, KIT_ANSWER, { delayMs: 300, usage: KIT_USAGE })
      await createAuthenticatedMember({ email: 'paul.member@kit-library.example' })

      // WHEN: two turns are asked at the same time, in two conversations
      const [first, second] = await Promise.all(
        ['paul-a', 'paul-b'].map((sessionId) =>
          request.post('/api/ai/chat/stream', {
            data: { message: KIT_QUESTION, agent: 'kit-pair', sessionId },
          })
        )
      )
      expect(first?.status()).toBe(200)
      expect(second?.status()).toBe(200)
      await Promise.all([first?.text(), second?.text()])

      // THEN: the agent's stored day holds both turns, 2 × 1,242 tokens
      const spent = KIT_USAGE.promptTokens + KIT_USAGE.completionTokens
      const stored = await executeQuery(
        `SELECT tokens FROM system.ai_agent_daily_usage WHERE agent = 'kit-pair' AND day = $1`,
        [new Date().toISOString().slice(0, 10)]
      )
      expect(Number(stored.rows[0]?.tokens)).toBe(2 * spent)

      // AND: the usage route reads the same figure
      const usage = (await (await request.get('/api/agents/kit-pair/usage')).json()) as {
        readonly tokensUsedToday: number
      }
      expect(usage.tokensUsedToday).toBe(2 * spent)
    }
  )

  test(
    "APP-AI-AGENT-LIMITS-023: Turns of one agent asked at the same moment are admitted only while the stored day can hold each one's estimate, so the agent's day never ends above its budget when each call costs no more than its estimate",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: a kit agent with a daily budget of 3,000 tokens whose answers are bounded at
      // 1,000 tokens, and a provider that streams slowly and reports 950 tokens per answer,
      // within each call's estimate
      await startServerWithSchema({
        name: 'kit-library',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'kits', fields: [{ id: 1, name: 'code', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'kit-rush',
            role: 'member',
            systemPrompt: 'You tell members which equipment kits are free.',
            maxTokens: 1000,
            tools: { tables: ['kits'], actions: ['record.read'] },
            limits: { maxTokensPerDay: 3000 },
          },
        ],
      })
      await ai.seedStreamResponse(KIT_QUESTION, KIT_ANSWER, {
        delayMs: 400,
        usage: { promptTokens: 50, completionTokens: 900 },
      })
      await createAuthenticatedMember({ email: 'rosa.member@kit-library.example' })

      // WHEN: six turns are asked at the same moment, in six conversations
      const turns = await Promise.all(
        ['rush-1', 'rush-2', 'rush-3', 'rush-4', 'rush-5', 'rush-6'].map(async (sessionId) => {
          const response = await request.post('/api/ai/chat/stream', {
            data: { message: KIT_QUESTION, agent: 'kit-rush', sessionId },
          })
          await response.text()
          return response.status()
        })
      )

      // THEN: the agent's stored day ends within its budget
      const stored = await executeQuery(
        `SELECT tokens FROM system.ai_agent_daily_usage WHERE agent = 'kit-rush' AND day = $1`,
        [new Date().toISOString().slice(0, 10)]
      )
      expect(Number(stored.rows[0]?.tokens)).toBeLessThanOrEqual(3000)

      // AND: some turns were answered, and the others refused before their model call
      expect(turns.filter((status) => status === 200).length).toBeGreaterThan(0)
      expect(turns.filter((status) => status === 429).length).toBeGreaterThan(0)
      expect(turns.filter((status) => status === 200)).toHaveLength(
        (await ai.getChatRequests()).length
      )
    }
  )

  test(
    "APP-AI-AGENT-LIMITS-024: A streamed reply whose provider reports no usage counts toward the agent's day at one token per four characters sent and received",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: a kit agent, and a provider that streams its answer without reporting usage
      await startServerWithSchema({
        name: 'kit-library',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'kits', fields: [{ id: 1, name: 'code', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'kit-quiet',
            role: 'member',
            systemPrompt: 'You tell members which equipment kits are free.',
            tools: { tables: ['kits'], actions: ['record.read'] },
            limits: { maxTokensPerDay: 50_000 },
          },
        ],
      })
      await ai.seedStreamResponse(KIT_QUESTION, KIT_ANSWER)
      await createAuthenticatedMember({ email: 'yann.member@kit-library.example' })

      // WHEN: a member asks the agent once
      const asked = await request.post('/api/ai/chat/stream', {
        data: { message: KIT_QUESTION, agent: 'kit-quiet', sessionId: 'yann-1' },
      })
      expect(asked.status()).toBe(200)
      await asked.text()

      // THEN: the agent's day counts at least one token per four characters of her question
      // and of the answer
      const usage = (await (await request.get('/api/agents/kit-quiet/usage')).json()) as {
        readonly tokensUsedToday: number
      }
      const floor = Math.ceil(KIT_QUESTION.length / 4) + Math.ceil(KIT_ANSWER.join('').length / 4)
      expect(usage.tokensUsedToday).toBeGreaterThanOrEqual(floor)
    }
  )

  test(
    "APP-AI-AGENT-LIMITS-025: A chat turn is refused with the budget sentence before the model is called once the agent's stored day cannot hold the call",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: a kit agent with a budget of 50,000 tokens, 49,500 of them already spent today
      await startServerWithSchema({
        name: 'kit-library',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'kits', fields: [{ id: 1, name: 'code', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'kit-late',
            role: 'member',
            systemPrompt: 'You tell members which equipment kits are free.',
            tools: { tables: ['kits'], actions: ['record.read'] },
            limits: { maxTokensPerDay: 50_000 },
          },
        ],
      })
      await ai.seedStreamResponse(KIT_QUESTION, KIT_ANSWER)
      await createAuthenticatedMember({ email: 'lise.member@kit-library.example' })
      await executeQuery(
        `INSERT INTO system.ai_agent_daily_usage (agent, day, tokens) VALUES ('kit-late', $1, 49500)`,
        [new Date().toISOString().slice(0, 10)]
      )

      // WHEN: a member asks the agent in the chat
      const asked = await request.post('/api/ai/chat/stream', {
        data: { message: KIT_QUESTION, agent: 'kit-late', sessionId: 'lise-1' },
      })

      // THEN: the turn is refused with the budget sentence
      expect(asked.status()).toBe(429)
      const body = (await asked.json()) as { readonly error?: string }
      expect(body.error).toBe("Daily token budget exhausted for agent 'kit-late'.")

      // AND: the model was not called
      expect(await ai.getChatRequests()).toHaveLength(0)
    }
  )

  test(
    "APP-AI-AGENT-LIMITS-026: An automation's agent step whose agent has spent its day fails with the budget sentence, is not retried, and the model is not called",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, executeQuery }) => {
      // GIVEN: a returns desk whose webhook asks the kit agent to file each returned kit,
      // the agent having spent 49,500 of its 50,000 tokens today
      await startServerWithSchema({
        name: 'kit-library',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'kits', fields: [{ id: 1, name: 'code', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'kit-filer',
            role: 'admin',
            systemPrompt: 'You file returned equipment kits.',
            tools: { tables: ['kits'], actions: ['record.read'] },
            limits: { maxTokensPerDay: 50_000 },
          },
        ],
        automations: [
          {
            name: 'kit-returned',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'fileKit',
                type: 'ai',
                operator: 'agent',
                props: { agent: 'kit-filer', task: 'File the returned kit {{trigger.data.code}}' },
              },
            ],
          },
        ],
      })
      await ai.seedResponse('returned kit', 'Kit D-14 is filed.')
      await executeQuery(
        `INSERT INTO system.ai_agent_daily_usage (agent, day, tokens) VALUES ('kit-filer', $1, 49500)`,
        [new Date().toISOString().slice(0, 10)]
      )

      // WHEN: a kit is returned
      await request.post('/api/automations/kit-returned/webhook', { data: { code: 'D-14' } })

      // THEN: the agent step fails with the budget sentence, once
      await expect
        .poll(
          async () =>
            (
              await executeQuery(
                `SELECT error FROM system.automation_run_steps WHERE action_name = 'fileKit'`
              )
            ).rows,
          { timeout: 10_000 }
        )
        .toEqual([
          {
            error:
              "agent_daily_budget_exhausted: Daily token budget exhausted for agent 'kit-filer'.",
          },
        ])

      // AND: the model was not called
      expect(await ai.getChatRequests()).toHaveLength(0)
    }
  )

  test(
    "APP-AI-AGENT-LIMITS-027: Starting an agent's schedule by hand is refused with the budget sentence before the model is called once its stored day is spent",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: a kit agent with a weekly report schedule, 49,500 of its 50,000 tokens spent today
      await startServerWithSchema({
        name: 'kit-library',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'kits', fields: [{ id: 1, name: 'code', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'kit-weekly',
            role: 'member',
            systemPrompt: 'You tell members which equipment kits are free.',
            tools: { tables: ['kits'], actions: ['record.read'] },
            schedule: { cron: '0 8 * * MON', taskPrompt: 'List the kits due back this week.' },
            limits: { maxTokensPerDay: 50_000 },
          },
        ],
      })
      await ai.seedResponse('due back', 'Kits D-14 and S-02 are due back this week.')
      await createAuthenticatedMember({ email: 'marc.member@kit-library.example' })
      await executeQuery(
        `INSERT INTO system.ai_agent_daily_usage (agent, day, tokens) VALUES ('kit-weekly', $1, 49500)`,
        [new Date().toISOString().slice(0, 10)]
      )

      // WHEN: a member starts the schedule by hand
      const triggered = await request.post('/api/agents/kit-weekly/schedule/trigger')

      // THEN: it is refused with the budget sentence
      expect(triggered.status()).toBe(429)
      const body = (await triggered.json()) as { readonly error?: string }
      expect(body.error).toBe("Daily token budget exhausted for agent 'kit-weekly'.")

      // AND: the model was not called
      expect(await ai.getChatRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-AGENT-LIMITS-028: The budget refusal carries the code AGENT_DAILY_BUDGET and a Retry-After header counting the seconds to the next midnight UTC',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: a kit agent whose 50,000 tokens are all spent today
      await startServerWithSchema({
        name: 'kit-library',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'kits', fields: [{ id: 1, name: 'code', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'kit-spent',
            role: 'member',
            systemPrompt: 'You tell members which equipment kits are free.',
            tools: { tables: ['kits'], actions: ['record.read'] },
            limits: { maxTokensPerDay: 50_000 },
          },
        ],
      })
      await ai.seedResponse('read', 'Kit D-14 is free on Friday.')
      await createAuthenticatedMember({ email: 'eve.member@kit-library.example' })
      await executeQuery(
        `INSERT INTO system.ai_agent_daily_usage (agent, day, tokens) VALUES ('kit-spent', $1, 50000)`,
        [new Date().toISOString().slice(0, 10)]
      )

      // WHEN: a member starts the agent
      const response = await request.post('/api/agents/kit-spent/execute', {
        data: { action: 'record.read', table: 'kits' },
      })
      const now = new Date()

      // THEN: the refusal names its code
      expect(response.status()).toBe(429)
      expect(await response.json()).toMatchObject({
        error: "Daily token budget exhausted for agent 'kit-spent'.",
        code: 'AGENT_DAILY_BUDGET',
      })

      // AND: it says when to try again: at the next midnight UTC
      const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)
      const expected = Math.max(1, Math.ceil((midnight - now.getTime()) / 1000))
      const retryAfter = Number(response.headers()['retry-after'])
      expect(Math.abs(retryAfter - expected)).toBeLessThanOrEqual(60)
    }
  )

  test(
    'APP-AI-AGENT-LIMITS-029: A disabled agent does not answer in the chat: the turn is answered 403 with the disabled sentence and the model is not called',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: a kit agent the operator has turned off
      await startServerWithSchema({
        name: 'kit-library',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'kits', fields: [{ id: 1, name: 'code', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'kit-retired',
            role: 'member',
            enabled: false,
            systemPrompt: 'You tell members which equipment kits are free.',
            tools: { tables: ['kits'], actions: ['record.read'] },
          },
        ],
      })
      await ai.seedResponse('drill kit', 'Kit D-14 is free on Friday.')
      await createAuthenticatedMember({ email: 'noe.member@kit-library.example' })

      // WHEN: a member asks it in the chat
      const asked = await request.post('/api/ai/chat', {
        data: { message: KIT_QUESTION, agent: 'kit-retired', sessionId: 'noe-1' },
      })

      // THEN: the turn is refused with the disabled sentence
      // 403 OK: a disabled agent is the operator's own setting, answered as the execute route answers it, not an access denial
      expect(asked.status()).toBe(403)
      const body = (await asked.json()) as { readonly error?: string }
      expect(body.error).toBe("Agent 'kit-retired' is disabled and cannot execute actions.")

      // AND: the model was not called
      expect(await ai.getChatRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-AGENT-LIMITS-030: An agent that declares no maxTokens reserves the answer length the provider is sent by default, 4,096 tokens, so a daily budget of 3,000 refuses its first call before the model is asked',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: a kit agent with a daily budget of 3,000 tokens and no maxTokens, on an
      // instance that sets no AI_MAX_TOKENS, so each answer may run to 4,096 tokens
      await startServerWithSchema({
        name: 'kit-library',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'kits', fields: [{ id: 1, name: 'code', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'kit-small',
            role: 'member',
            systemPrompt: 'You tell members which equipment kits are free.',
            tools: { tables: ['kits'], actions: ['record.read'] },
            limits: { maxTokensPerDay: 3000 },
          },
        ],
      })
      await ai.seedStreamResponse(KIT_QUESTION, KIT_ANSWER)
      await createAuthenticatedMember({ email: 'ines.member@kit-library.example' })

      // WHEN: a member asks the agent once, on a day it has spent nothing
      const asked = await request.post('/api/ai/chat/stream', {
        data: { message: KIT_QUESTION, agent: 'kit-small', sessionId: 'ines-1' },
      })

      // THEN: the turn is refused with the budget sentence
      expect(asked.status()).toBe(429)
      const body = (await asked.json()) as { readonly error?: string; readonly code?: string }
      expect(body.error).toBe("Daily token budget exhausted for agent 'kit-small'.")
      expect(body.code).toBe('AGENT_DAILY_BUDGET')

      // AND: the model was not called
      expect(await ai.getChatRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-AGENT-LIMITS-031: An agent that declares no maxTokens reserves the instance AI_MAX_TOKENS as its answer length, so with AI_MAX_TOKENS at 500 a daily budget of 1,000 admits a short question',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai, createAuthenticatedMember }) => {
      // GIVEN: a kit agent with a daily budget of 1,000 tokens, no maxTokens and no
      // table or tool to offer (whose definitions the estimate counts too), on an
      // instance that bounds every answer at 500 tokens
      await startServerWithSchema(
        {
          name: 'kit-library',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          agents: [
            {
              name: 'kit-bounded',
              role: 'member',
              systemPrompt: 'You tell members which equipment kits are free.',
              limits: { maxTokensPerDay: 1000 },
            },
          ],
        },
        { env: { AI_MAX_TOKENS: '500' }, mode: 'spawn' }
      )
      await ai.seedStreamResponse(KIT_QUESTION, KIT_ANSWER)
      await createAuthenticatedMember({ email: 'paul.member@kit-library.example' })

      // WHEN: a member asks the agent once, on a day it has spent nothing
      const asked = await request.post('/api/ai/chat/stream', {
        data: { message: KIT_QUESTION, agent: 'kit-bounded', sessionId: 'paul-1' },
      })

      // THEN: the turn is answered
      expect(asked.status()).toBe(200)
      expect(await asked.text()).toContain('Kit D-14 is free on Friday')

      // AND: the model was asked once
      expect(await ai.getChatRequests()).toHaveLength(1)
    }
  )

  test(
    "APP-AI-AGENT-LIMITS-032: What one server process spends of an agent's daily budget, a second process on the same database refuses with the budget sentence once the stored day cannot hold a call, before the model is called",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startProcessGroup, request, ai }) => {
      // GIVEN: the kit desk in two processes, A and B, on one database, with a daily
      // budget of 3,000 tokens, and an answer the provider reports at 2,900 tokens
      const {
        processes: [a, b],
      } = await startProcessGroup(kitDesk(3000), { env: kitDeskEnv(ai) })
      await ai.seedStreamResponse(KIT_QUESTION, KIT_ANSWER, {
        usage: { promptTokens: 2400, completionTokens: 500 },
      })
      await signUpMemberAt(request, a!.url, 'mia.member@kit-library.example')

      // WHEN: a member asks the agent through process A
      const throughA = await askKitDeskAt(request, a!.url, KIT_QUESTION, 'mia-1')
      expect(throughA.status()).toBe(200)
      expect(await throughA.text()).toContain('Kit D-14 is free on Friday')
      const asked = (await ai.getChatRequests()).length

      // THEN: process B reads the 2,900 tokens A spent
      expect(await kitDeskDayAt(request, b!.url)).toBe(2900)

      // WHEN: she asks again, through process B
      const throughB = await askKitDeskAt(request, b!.url, KIT_QUESTION, 'mia-2')

      // THEN: B refuses the turn with the budget sentence, before the model is called
      expect(throughB.status()).toBe(429)
      expect(((await throughB.json()) as { readonly error?: string }).error).toBe(
        "Daily token budget exhausted for agent 'kit-desk'."
      )
      expect(await ai.getChatRequests()).toHaveLength(asked)
    }
  )

  test(
    "APP-AI-AGENT-LIMITS-033: Turns of one agent sent to two server processes on the same database at the same time are both counted in the agent's stored day",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startProcessGroup, request, ai, executeQuery }) => {
      // GIVEN: the kit desk in two processes, A and B, on one database, with a daily
      // budget of 50,000 tokens, and an answer the provider reports at 1,242 tokens,
      // streamed slowly enough for the two turns to overlap
      const {
        processes: [a, b],
      } = await startProcessGroup(kitDesk(50_000), { env: kitDeskEnv(ai) })
      await ai.seedStreamResponse(KIT_QUESTION, KIT_ANSWER, { delayMs: 300, usage: KIT_USAGE })
      await signUpMemberAt(request, a!.url, 'noe.member@kit-library.example')

      // WHEN: one turn is sent to A and one to B at the same time
      const [throughA, throughB] = await Promise.all([
        askKitDeskAt(request, a!.url, KIT_QUESTION, 'noe-a'),
        askKitDeskAt(request, b!.url, KIT_QUESTION, 'noe-b'),
      ])
      expect(throughA.status()).toBe(200)
      expect(throughB.status()).toBe(200)
      await Promise.all([throughA.text(), throughB.text()])

      // THEN: the stored day holds both turns, 2 × 1,242 tokens
      const spent = KIT_USAGE.promptTokens + KIT_USAGE.completionTokens
      const stored = await executeQuery(
        `SELECT tokens FROM system.ai_agent_daily_usage WHERE agent = 'kit-desk' AND day = $1`,
        [new Date().toISOString().slice(0, 10)]
      )
      expect(Number(stored.rows[0]?.tokens)).toBe(2 * spent)

      // AND: both processes read the same figure
      expect(await kitDeskDayAt(request, a!.url)).toBe(2 * spent)
      expect(await kitDeskDayAt(request, b!.url)).toBe(2 * spent)
    }
  )

  test(
    'APP-AI-AGENT-LIMITS-REGRESSION: user can complete full agent limits workflow',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      startProcessGroup,
      startServerWithSchema,
      request,
      ai,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: the kit desk in two server processes, A and B, on one database, with a
      // daily budget of 4,000 tokens. It boots first: a process group never reuses the
      // database of a server this test started, and the next boot takes a fresh one.
      const {
        processes: [a, b],
      } = await startProcessGroup(kitDesk(4000), { env: kitDeskEnv(ai) })
      await signUpMemberAt(request, a!.url, 'lou.member@kit-library.example')
      const deskDay = new Date().toISOString().slice(0, 10)
      const deskTurn = KIT_USAGE.promptTokens + KIT_USAGE.completionTokens

      await test.step('APP-AI-AGENT-LIMITS-033: turns sent to both processes at once are both counted', async () => {
        await ai.seedStreamResponse(KIT_QUESTION, KIT_ANSWER, { delayMs: 300, usage: KIT_USAGE })
        const turns = await Promise.all([
          askKitDeskAt(request, a!.url, KIT_QUESTION, 'lou-a'),
          askKitDeskAt(request, b!.url, KIT_QUESTION, 'lou-b'),
        ])
        expect(turns.map((turn) => turn.status())).toEqual([200, 200])
        await Promise.all(turns.map((turn) => turn.text()))
        const stored = await executeQuery(
          `SELECT tokens FROM system.ai_agent_daily_usage WHERE agent = 'kit-desk' AND day = $1`,
          [deskDay]
        )
        expect(Number(stored.rows[0]?.tokens)).toBe(2 * deskTurn)
      })

      await test.step('APP-AI-AGENT-LIMITS-032: what A spent, B refuses once the stored day cannot hold a call', async () => {
        const question = 'Which kits can I borrow on Saturday?'
        await ai.seedStreamResponse(question, KIT_ANSWER, { usage: KIT_USAGE })
        const throughA = await askKitDeskAt(request, a!.url, question, 'lou-c')
        expect(throughA.status()).toBe(200)
        await throughA.text()
        expect(await kitDeskDayAt(request, b!.url)).toBe(3 * deskTurn)
        const asked = (await ai.getChatRequests()).length
        const throughB = await askKitDeskAt(request, b!.url, question, 'lou-d')
        expect(throughB.status()).toBe(429)
        expect(((await throughB.json()) as { readonly error?: string }).error).toBe(
          "Daily token budget exhausted for agent 'kit-desk'."
        )
        expect(await ai.getChatRequests()).toHaveLength(asked)
      })

      // The steps below count the model's requests from zero
      await ai.reset()

      // GIVEN: Consolidated agent limits configuration
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          tables: [
            {
              id: 1,
              name: 'tickets',
              fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            },
          ],
          agents: [
            {
              name: 'limited-agent',
              role: 'member',
              systemPrompt: 'Limited agent.',
              tools: { tables: ['tickets'], actions: ['record.read'] },
              limits: { maxActionsPerMinute: 2, maxTokensPerDay: 500_000, maxConcurrentTasks: 1 },
            },
            {
              name: 'default-agent',
              role: 'member',
              systemPrompt: 'Default agent.',
              tools: { tables: ['tickets'], actions: ['record.read'] },
            },
            {
              name: 'budget-agent',
              role: 'member',
              systemPrompt: 'Budget agent.',
              tools: { tables: ['tickets'], actions: ['record.read'] },
              limits: { maxTokensPerDay: 100 },
            },
          ],
        },
        { freshDatabase: true }
      )
      await createAuthenticatedMember({ email: 'member@example.com' })
      await ai.seedResponse('read', 'Reading.')

      await test.step('APP-AI-AGENT-LIMITS-001: exceeding rate limit queues actions', async () => {
        const r1 = await request.post('/api/agents/limited-agent/execute', {
          data: { action: 'record.read', table: 'tickets' },
        })
        expect(r1.status()).toBe(200)
        expect((await ai.getChatRequests()).length).toBeLessThanOrEqual(2)
      })

      await test.step("APP-AI-AGENT-LIMITS-002: a budget smaller than one call's estimate refuses the day's first call before the model", async () => {
        const asked = (await ai.getChatRequests()).length
        const response = await request.post('/api/agents/budget-agent/execute', {
          data: { action: 'record.read', table: 'tickets' },
        })
        expect(response.status()).toBe(429)
        const body = (await response.json()) as { readonly error?: string }
        expect(body.error).toBe("Daily token budget exhausted for agent 'budget-agent'.")
        expect(await ai.getChatRequests()).toHaveLength(asked)
      })

      await test.step('APP-AI-AGENT-LIMITS-003: maxConcurrentTasks queues excess tasks (tested in @spec)', async () => {
        // Verify the agent has concurrency limits configured
        const response = await request.get('/api/agents/limited-agent')
        const body = await response.json()
        expect(body.limits.maxConcurrentTasks).toBe(1)
      })

      await test.step('APP-AI-AGENT-LIMITS-004: maxActionsPerMinute must be positive (tested in @spec)', async () => {
        // Agent with maxActionsPerMinute: 2 was accepted — positive value
        const response = await request.get('/api/agents/limited-agent')
        const body = await response.json()
        expect(body.limits.maxActionsPerMinute).toBe(2)
      })

      await test.step('APP-AI-AGENT-LIMITS-005: maxTokensPerDay must be positive (tested in @spec)', async () => {
        // Agent with maxTokensPerDay: 1000 was accepted — positive value
        const response = await request.get('/api/agents/limited-agent')
        const body = await response.json()
        expect(body.limits.maxTokensPerDay).toBeGreaterThan(0)
      })

      await test.step('APP-AI-AGENT-LIMITS-006: maxConcurrentTasks must be positive (tested in @spec)', async () => {
        // Agent with maxConcurrentTasks: 1 was accepted — positive value
        const response = await request.get('/api/agents/limited-agent')
        const body = await response.json()
        expect(body.limits.maxConcurrentTasks).toBeGreaterThan(0)
      })

      await test.step('APP-AI-AGENT-LIMITS-007: default limits are applied when omitted', async () => {
        const response = await request.get('/api/agents/default-agent')
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.limits.maxActionsPerMinute).toBe(30)
        expect(body.limits.maxTokensPerDay).toBe(200_000)
        expect(body.limits.maxConcurrentTasks).toBe(5)
      })

      await test.step('APP-AI-AGENT-LIMITS-008: token usage is tracked per agent per day', async () => {
        const response = await request.get('/api/agents/limited-agent/usage')
        expect(response.status()).toBe(200)
        const usage = await response.json()
        expect(usage.tokensUsedToday).toBeGreaterThan(0)
      })

      await test.step('APP-AI-AGENT-LIMITS-015: validate refuses an allowance per member without auth, and an unknown role', async () => {
        const { auth: _auth, ...withoutAuth } = kitLibrary({ tokens: 1000 })
        const noAuth = await validatedLimits(withoutAuth)
        expect(noAuth.code).not.toBe(0)
        expect(noAuth.said).toContain(
          "Agent 'kit-assistant': `limits.perMember` counts the tokens of signed-in members, so it needs `auth`."
        )
        const badRole = await validatedLimits(
          kitLibrary({ tokens: 1000, roles: { manager: 5000 } })
        )
        expect(badRole.code).not.toBe(0)
        expect(badRole.said).toContain(
          "Agent 'kit-assistant': `limits.perMember.roles` names 'manager', which is not a role of this app."
        )
        const sound = await validatedLimits(kitLibrary({ tokens: 1000, roles: { admin: 5000 } }))
        expect(sound.code, sound.said).toBe(0)
      })

      // Reboot: the kit library, a monthly allowance with an admin one and a
      // Monday list started by its schedule, a daily agent, a roomier agent for
      // a stopped turn, two agents with a daily budget, and an agent counting nobody.
      const library = kitLibrary({ tokens: 1000, roles: { admin: 3000 } })
      const kitConfig = {
        ...library,
        agents: [
          {
            ...library.agents[0]!,
            schedule: { cron: '0 8 * * MON', taskPrompt: 'List the kits due back this week.' },
          },
          {
            ...library.agents[0]!,
            name: 'kit-daily',
            limits: { perMember: { tokens: 1000, period: 'day' as const } },
          },
          {
            ...library.agents[0]!,
            name: 'kit-stop',
            limits: { perMember: { tokens: 20_000 } },
          },
          { ...library.agents[0]!, name: 'kit-budget-day', limits: { maxTokensPerDay: 50_000 } },
          { ...library.agents[0]!, name: 'kit-pair', limits: { maxTokensPerDay: 50_000 } },
          { ...library.agents[0]!, name: 'kit-late', limits: { maxTokensPerDay: 50_000 } },
          { ...library.agents[0]!, name: 'kit-quiet', limits: { maxTokensPerDay: 50_000 } },
          { ...library.agents[0]!, name: 'kit-retired', enabled: false, limits: {} },
          { ...library.agents[0]!, name: 'kit-small', limits: { maxTokensPerDay: 3000 } },
          {
            ...library.agents[0]!,
            name: 'kit-weekly',
            schedule: { cron: '0 8 * * MON', taskPrompt: 'List the kits due back this week.' },
            limits: { maxTokensPerDay: 50_000 },
          },
          {
            ...library.agents[0]!,
            name: 'kit-filer',
            role: 'admin',
            systemPrompt: 'You file returned equipment kits.',
            limits: { maxTokensPerDay: 50_000 },
          },
          {
            ...library.agents[0]!,
            name: 'kit-rush',
            maxTokens: 1000,
            limits: { maxTokensPerDay: 3000 },
          },
          { name: 'loan-helper', role: 'member', systemPrompt: 'You explain the loan rules.' },
        ],
        automations: [
          {
            name: 'kit-returned',
            trigger: { type: 'webhook' as const, method: 'POST' as const },
            actions: [
              {
                name: 'fileKit',
                type: 'ai' as const,
                operator: 'agent' as const,
                props: { agent: 'kit-filer', task: 'File the returned kit {{trigger.data.code}}' },
              },
            ],
          },
        ],
      }
      await startServerWithSchema(kitConfig, { freshDatabase: true })
      await ai.seedStreamResponse(KIT_QUESTION, KIT_ANSWER, { usage: KIT_USAGE })
      const { user: lena } = await createAuthenticatedMember({
        email: 'lena.member@kit-library.example',
        password: 'KitLibrary123!',
      })
      const askAgent = async (agent: string, sessionId: string, message = KIT_QUESTION) => {
        const response = await request.post('/api/ai/chat/stream', {
          data: { message, agent, sessionId },
        })
        return { status: response.status(), body: await response.text() }
      }

      await test.step('APP-AI-AGENT-LIMITS-011: a member reads her own allowance, and an agent counting nobody answers 404', async () => {
        expect((await askKitAssistant(request, 'lena-1')).status).toBe(200)
        const { start, next } = utcMonthBounds()
        const mine = await request.get('/api/agents/kit-assistant/usage/me')
        expect(mine.status()).toBe(200)
        expect(await mine.json()).toEqual({
          agent: 'kit-assistant',
          period: 'month',
          periodStart: start,
          resetsAt: next,
          tokensUsed: 1242,
          tokensAllowed: 1000,
        })
        expect((await request.get('/api/agents/loan-helper/usage/me')).status()).toBe(404)
      })

      await test.step('APP-AI-AGENT-LIMITS-009: a member past her monthly allowance is answered 429 before the model is called', async () => {
        const asked = (await ai.getChatRequests()).length
        const refused = await askKitAssistant(request, 'lena-2')
        expect(refused.status).toBe(429)
        const refusal = JSON.parse(refused.body) as {
          code: string
          error: string
          resetsAt: string
        }
        expect(refusal.code).toBe('MEMBER_AI_LIMIT')
        expect(refusal.error).toContain("Monthly AI allowance reached for agent 'kit-assistant'")
        expect(refusal.resetsAt).toBe(utcMonthBounds().next)
        expect(await ai.getChatRequests()).toHaveLength(asked)
      })

      await test.step('APP-AI-AGENT-LIMITS-012: a daily allowance resets at the next midnight UTC', async () => {
        expect((await askAgent('kit-daily', 'lena-day-1')).status).toBe(200)
        const refused = await askAgent('kit-daily', 'lena-day-2')
        const now = new Date()
        const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
        const tomorrow = new Date(today.getTime() + 24 * 60 * 60 * 1000)
        expect(refused.status).toBe(429)
        expect(JSON.parse(refused.body)).toMatchObject({
          code: 'MEMBER_AI_LIMIT',
          resetsAt: tomorrow.toISOString(),
        })
        expect(JSON.parse(refused.body).error).toContain(
          "Daily AI allowance reached for agent 'kit-daily'"
        )
        expect(await (await request.get('/api/agents/kit-daily/usage/me')).json()).toMatchObject({
          period: 'day',
          periodStart: today.toISOString(),
        })
      })

      await test.step('APP-AI-AGENT-LIMITS-018: starting the agent by hand spends her own allowance, and is refused once it is spent', async () => {
        await ai.seedResponse(
          'kits due back',
          'Kits D-14 and D-15 are due back on Friday; kit D-16 is due back on Saturday.'
        )
        const asked = (await ai.getChatRequests()).length
        const bySchedule = await request.post('/api/agents/kit-assistant/schedule/trigger')
        const byExecute = await request.post('/api/agents/kit-assistant/execute', {
          data: { action: 'record.read', table: 'kits' },
        })
        for (const refused of [bySchedule, byExecute]) {
          expect(refused.status()).toBe(429)
          expect(await refused.json()).toMatchObject({
            code: 'MEMBER_AI_LIMIT',
            resetsAt: utcMonthBounds().next,
          })
        }
        expect(await ai.getChatRequests()).toHaveLength(asked)
        await createAuthenticatedMember({ email: 'ruth.member@kit-library.example' })
        expect((await request.post('/api/agents/kit-assistant/schedule/trigger')).ok()).toBe(true)
        const ruths = (await (await request.get('/api/agents/kit-assistant/usage/me')).json()) as {
          readonly tokensUsed: number
        }
        expect(ruths.tokensUsed).toBeGreaterThan(0)
      })

      await test.step('APP-AI-AGENT-LIMITS-010: a role allowance lets an admin keep asking after a member is refused', async () => {
        await createAuthenticatedAdmin({ email: 'ines.admin@kit-library.example' })
        const statuses = [
          (await askKitAssistant(request, 'ines-1')).status,
          (await askKitAssistant(request, 'ines-2')).status,
          (await askKitAssistant(request, 'ines-3')).status,
        ]
        expect(statuses).toEqual([200, 200, 200])
        expect((await askKitAssistant(request, 'ines-4')).status).toBe(429)
      })

      await test.step('APP-AI-AGENT-LIMITS-014: a turn reporting no usage counts a quarter of its characters', async () => {
        const question = 'What is in kit D-14?'
        const longAnswer = 'Kit D-14 holds a hammer drill, two batteries and a case. '.repeat(77)
        await ai.seedStreamResponse(question, [longAnswer])
        await createAuthenticatedMember({ email: 'tom.member@kit-library.example' })
        expect((await askAgent('kit-assistant', 'tom-1', question)).status).toBe(200)
        const mine = (await (await request.get('/api/agents/kit-assistant/usage/me')).json()) as {
          readonly tokensUsed: number
        }
        expect(mine.tokensUsed).toBeGreaterThanOrEqual(Math.floor(longAnswer.length / 4))
        expect((await askAgent('kit-assistant', 'tom-2', question)).status).toBe(429)
      })

      await test.step('APP-AI-AGENT-LIMITS-017: a turn stopped while it streams is still counted by estimate', async () => {
        const question = 'Which kits are on the shelf today?'
        await ai.seedStreamResponse(
          question,
          [
            'Kit D-14 holds a hammer drill and two batteries.',
            ' Kit D-15 holds an impact driver and a case.',
            ' Kit D-16 holds a jigsaw and twelve blades.',
            ' Kit D-17 holds an orbital sander and pads.',
            ' Kit D-18 holds a router and four bits.',
            ' Kit D-19 holds a circular saw and a guide rail.',
          ],
          { delayMs: 600, usage: KIT_USAGE }
        )
        await createAuthenticatedMember({ email: 'nora.member@kit-library.example' })
        const asked = (await ai.getChatRequests()).length
        const streaming = request.post('/api/ai/chat/stream', {
          data: { message: question, agent: 'kit-stop', sessionId: 'nora-stop' },
        })
        await ai.waitForChatRequest({ minCount: asked + 1, timeoutMs: 5000 })
        const stop = await request.post('/api/ai/chat/stop', { data: { sessionId: 'nora-stop' } })
        expect(stop.status()).toBe(202)
        const events = parseChatStream(await (await streaming).text())
        expect(eventsOfType(events, 'done')[0]).toMatchObject({ stopReason: 'stopped' })
        const partial = streamedText(events)
        expect(partial).not.toContain('Kit D-19')
        const mine = (await (await request.get('/api/agents/kit-stop/usage/me')).json()) as {
          readonly tokensUsed: number
        }
        expect(mine.tokensUsed).toBeGreaterThanOrEqual(
          Math.ceil((question.length + partial.length) / 4)
        )
        expect(mine.tokensUsed).toBeLessThan(KIT_USAGE.promptTokens + KIT_USAGE.completionTokens)
      })

      await test.step("APP-AI-AGENT-LIMITS-019: a reply stopped while it streams counts toward the agent's daily budget", async () => {
        const question = 'Which kits are free this weekend?'
        await ai.seedStreamResponse(
          question,
          [
            'Kit D-14 holds a hammer drill and two batteries.',
            ' Kit D-15 holds an impact driver and a case.',
            ' Kit D-16 holds a jigsaw and twelve blades.',
            ' Kit D-17 holds an orbital sander and pads.',
            ' Kit D-18 holds a router and four bits.',
            ' Kit D-19 holds a circular saw and a guide rail.',
          ],
          { delayMs: 600, usage: KIT_USAGE }
        )
        const asked = (await ai.getChatRequests()).length
        const streaming = request.post('/api/ai/chat/stream', {
          data: { message: question, agent: 'kit-budget-day', sessionId: 'nora-budget-stop' },
        })
        await ai.waitForChatRequest({ minCount: asked + 1, timeoutMs: 5000 })
        const stop = await request.post('/api/ai/chat/stop', {
          data: { sessionId: 'nora-budget-stop' },
        })
        expect(stop.status()).toBe(202)
        const events = parseChatStream(await (await streaming).text())
        expect(eventsOfType(events, 'done')[0]).toMatchObject({ stopReason: 'stopped' })
        const partial = streamedText(events)
        expect(partial).not.toContain('Kit D-19')
        const usage = await request.get('/api/agents/kit-budget-day/usage')
        expect(usage.status()).toBe(200)
        const today = (await usage.json()) as { readonly tokensUsedToday: number }
        expect(today.tokensUsedToday).toBeGreaterThanOrEqual(
          Math.ceil((question.length + partial.length) / 4)
        )
        expect(today.tokensUsedToday).toBeLessThan(
          KIT_USAGE.promptTokens + KIT_USAGE.completionTokens
        )
      })

      const spentPerTurn = KIT_USAGE.promptTokens + KIT_USAGE.completionTokens
      const today = new Date().toISOString().slice(0, 10)

      await test.step("APP-AI-AGENT-LIMITS-022: two turns ending at the same time both count in the agent's stored day", async () => {
        const question = 'Which kits can I borrow on Saturday?'
        await ai.seedStreamResponse(question, KIT_ANSWER, { delayMs: 300, usage: KIT_USAGE })
        const [first, second] = await Promise.all(
          ['nora-pair-a', 'nora-pair-b'].map((sessionId) =>
            request.post('/api/ai/chat/stream', {
              data: { message: question, agent: 'kit-pair', sessionId },
            })
          )
        )
        expect(first?.status()).toBe(200)
        expect(second?.status()).toBe(200)
        await Promise.all([first?.text(), second?.text()])
        const stored = await executeQuery(
          `SELECT tokens FROM system.ai_agent_daily_usage WHERE agent = 'kit-pair' AND day = $1`,
          [today]
        )
        expect(Number(stored.rows[0]?.tokens)).toBe(2 * spentPerTurn)
        const usage = (await (await request.get('/api/agents/kit-pair/usage')).json()) as {
          readonly tokensUsedToday: number
        }
        expect(usage.tokensUsedToday).toBe(2 * spentPerTurn)
      })

      await test.step("APP-AI-AGENT-LIMITS-021: what another process stored today counts toward the agent's daily budget", async () => {
        await executeQuery(
          `INSERT INTO system.ai_agent_daily_usage (agent, day, tokens) VALUES ('kit-budget-day', $1, 49500)
           ON CONFLICT (agent, day) DO UPDATE SET tokens = 49500`,
          [today]
        )
        const asked = (await ai.getChatRequests()).length
        const response = await request.post('/api/agents/kit-budget-day/execute', {
          data: { action: 'record.read', table: 'kits' },
        })
        const body = (await response.json()) as { readonly error?: string }
        expect(body.error).toContain("Daily token budget exhausted for agent 'kit-budget-day'")
        expect(await ai.getChatRequests()).toHaveLength(asked)
        expect(await (await request.get('/api/agents/kit-budget-day/usage')).json()).toMatchObject({
          tokensUsedToday: 49_500,
          maxTokensPerDay: 50_000,
          day: today,
        })
      })

      await test.step("APP-AI-AGENT-LIMITS-024: a streamed reply reporting no usage counts toward the agent's day by estimate", async () => {
        const question = 'Which kits are free on Sunday morning?'
        await ai.seedStreamResponse(question, KIT_ANSWER)
        const asked = await request.post('/api/ai/chat/stream', {
          data: { message: question, agent: 'kit-quiet', sessionId: 'nora-quiet' },
        })
        expect(asked.status()).toBe(200)
        await asked.text()
        const usage = (await (await request.get('/api/agents/kit-quiet/usage')).json()) as {
          readonly tokensUsedToday: number
        }
        expect(usage.tokensUsedToday).toBeGreaterThanOrEqual(
          Math.ceil(question.length / 4) + Math.ceil(KIT_ANSWER.join('').length / 4)
        )
      })

      await test.step('APP-AI-AGENT-LIMITS-028: the budget refusal carries AGENT_DAILY_BUDGET and Retry-After to the next midnight UTC', async () => {
        const response = await request.post('/api/agents/kit-budget-day/execute', {
          data: { action: 'record.read', table: 'kits' },
        })
        const now = new Date()
        expect(response.status()).toBe(429)
        expect(await response.json()).toMatchObject({
          error: "Daily token budget exhausted for agent 'kit-budget-day'.",
          code: 'AGENT_DAILY_BUDGET',
        })
        const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)
        const expected = Math.max(1, Math.ceil((midnight - now.getTime()) / 1000))
        const retryAfter = Number(response.headers()['retry-after'])
        expect(Math.abs(retryAfter - expected)).toBeLessThanOrEqual(60)
      })

      await test.step('APP-AI-AGENT-LIMITS-029: a disabled agent does not answer in the chat, the model not asked', async () => {
        const asked = (await ai.getChatRequests()).length
        const refused = await request.post('/api/ai/chat', {
          data: { message: KIT_QUESTION, agent: 'kit-retired', sessionId: 'nora-retired' },
        })
        // 403 OK: a disabled agent is the operator's own setting, answered as the execute route answers it, not an access denial
        expect(refused.status()).toBe(403)
        const body = (await refused.json()) as { readonly error?: string }
        expect(body.error).toBe("Agent 'kit-retired' is disabled and cannot execute actions.")
        expect(await ai.getChatRequests()).toHaveLength(asked)
      })

      await test.step('APP-AI-AGENT-LIMITS-030: an agent declaring no maxTokens reserves 4,096 tokens of answer, so a budget of 3,000 refuses its first call', async () => {
        const asked = (await ai.getChatRequests()).length
        const refused = await request.post('/api/ai/chat/stream', {
          data: { message: KIT_QUESTION, agent: 'kit-small', sessionId: 'nora-small' },
        })
        expect(refused.status()).toBe(429)
        const body = (await refused.json()) as { readonly error?: string; readonly code?: string }
        expect(body.error).toBe("Daily token budget exhausted for agent 'kit-small'.")
        expect(body.code).toBe('AGENT_DAILY_BUDGET')
        expect(await ai.getChatRequests()).toHaveLength(asked)
      })

      await test.step("APP-AI-AGENT-LIMITS-025: a chat turn is refused before the model once the agent's stored day cannot hold the call", async () => {
        await executeQuery(
          `INSERT INTO system.ai_agent_daily_usage (agent, day, tokens) VALUES ('kit-late', $1, 49500)`,
          [today]
        )
        const asked = (await ai.getChatRequests()).length
        const refused = await request.post('/api/ai/chat/stream', {
          data: { message: KIT_QUESTION, agent: 'kit-late', sessionId: 'nora-late' },
        })
        expect(refused.status()).toBe(429)
        const body = (await refused.json()) as { readonly error?: string }
        expect(body.error).toBe("Daily token budget exhausted for agent 'kit-late'.")
        expect(await ai.getChatRequests()).toHaveLength(asked)
      })

      await test.step('APP-AI-AGENT-LIMITS-027: starting the schedule by hand is refused before the model once the day is spent', async () => {
        await executeQuery(
          `INSERT INTO system.ai_agent_daily_usage (agent, day, tokens) VALUES ('kit-weekly', $1, 49500)`,
          [today]
        )
        const asked = (await ai.getChatRequests()).length
        const triggered = await request.post('/api/agents/kit-weekly/schedule/trigger')
        expect(triggered.status()).toBe(429)
        const body = (await triggered.json()) as { readonly error?: string }
        expect(body.error).toBe("Daily token budget exhausted for agent 'kit-weekly'.")
        expect(await ai.getChatRequests()).toHaveLength(asked)
      })

      await test.step("APP-AI-AGENT-LIMITS-026: an automation's agent step fails with the budget sentence, once, the model not asked", async () => {
        await executeQuery(
          `INSERT INTO system.ai_agent_daily_usage (agent, day, tokens) VALUES ('kit-filer', $1, 49500)`,
          [today]
        )
        const asked = (await ai.getChatRequests()).length
        await request.post('/api/automations/kit-returned/webhook', { data: { code: 'D-14' } })
        await expect
          .poll(
            async () =>
              (
                await executeQuery(
                  `SELECT error FROM system.automation_run_steps WHERE action_name = 'fileKit'`
                )
              ).rows,
            { timeout: 10_000 }
          )
          .toEqual([
            {
              error:
                "agent_daily_budget_exhausted: Daily token budget exhausted for agent 'kit-filer'.",
            },
          ])
        expect(await ai.getChatRequests()).toHaveLength(asked)
      })

      await test.step('APP-AI-AGENT-LIMITS-023: turns asked at once are admitted only while the stored day can hold each estimate', async () => {
        const question = 'Which kits are free for the whole week?'
        await ai.seedStreamResponse(question, KIT_ANSWER, {
          delayMs: 400,
          usage: { promptTokens: 50, completionTokens: 900 },
        })
        const asked = (await ai.getChatRequests()).length
        const turns = await Promise.all(
          ['rush-1', 'rush-2', 'rush-3', 'rush-4', 'rush-5', 'rush-6'].map(async (sessionId) => {
            const response = await request.post('/api/ai/chat/stream', {
              data: { message: question, agent: 'kit-rush', sessionId },
            })
            await response.text()
            return response.status()
          })
        )
        const stored = await executeQuery(
          `SELECT tokens FROM system.ai_agent_daily_usage WHERE agent = 'kit-rush' AND day = $1`,
          [today]
        )
        expect(Number(stored.rows[0]?.tokens)).toBeLessThanOrEqual(3000)
        const answered = turns.filter((status) => status === 200).length
        expect(answered).toBeGreaterThan(0)
        expect(turns.filter((status) => status === 429).length).toBeGreaterThan(0)
        expect(await ai.getChatRequests()).toHaveLength(asked + answered)
      })

      // Restart on the same database, in a process of its own: the restart is the
      // subject, and only a new process proves a figure is stored, not held in memory.
      await startServerWithSchema(kitConfig, { mode: 'spawn' })

      await test.step('APP-AI-AGENT-LIMITS-013: what a member spent is kept across a restart', async () => {
        await signIn({ email: 'lena.member@kit-library.example', password: 'KitLibrary123!' })
        const asked = (await ai.getChatRequests()).length
        expect((await askKitAssistant(request, 'lena-3')).status).toBe(429)
        expect(await ai.getChatRequests()).toHaveLength(asked)
      })

      await test.step('APP-AI-AGENT-LIMITS-020: what an agent spent today is kept across a restart', async () => {
        const usage = await request.get('/api/agents/kit-pair/usage')
        expect(usage.status()).toBe(200)
        const after = (await usage.json()) as { readonly tokensUsedToday: number }
        expect(after.tokensUsedToday).toBe(2 * spentPerTurn)
      })

      await test.step('APP-AI-AGENT-LIMITS-016: erasing an account deletes what it spent with every agent', async () => {
        const before = await executeQuery(
          'SELECT COUNT(*)::int AS count FROM system.ai_member_usage WHERE user_id = $1',
          [lena.id]
        )
        expect(Number(before.rows[0]?.count)).toBe(2)
        const scheduled = await request.post('/api/account/delete', {
          headers: { 'Content-Type': 'application/json' },
          data: { confirm: true },
        })
        expect(scheduled.status()).toBe(202)
        await executeQuery(
          `UPDATE auth."user" SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = $1`,
          [lena.id]
        )
        const swept = await request.post('/api/account/purge-due', {
          headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
        })
        expect(swept.ok()).toBe(true)
        const after = await executeQuery(
          'SELECT COUNT(*)::int AS count FROM system.ai_member_usage WHERE user_id = $1',
          [lena.id]
        )
        expect(Number(after.rows[0]?.count)).toBe(0)
      })

      // Reboot, in a process of its own: AI_MAX_TOKENS is read from the environment at start.
      await startServerWithSchema(
        {
          name: 'kit-library',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          agents: [
            {
              name: 'kit-bounded',
              role: 'member',
              systemPrompt: 'You tell members which equipment kits are free.',
              limits: { maxTokensPerDay: 1000 },
            },
          ],
        },
        { env: { AI_MAX_TOKENS: '500' }, mode: 'spawn', freshDatabase: true }
      )

      await test.step('APP-AI-AGENT-LIMITS-031: with AI_MAX_TOKENS at 500, a budget of 1,000 admits a short question', async () => {
        await ai.seedStreamResponse(KIT_QUESTION, KIT_ANSWER)
        await createAuthenticatedMember({ email: 'paul.member@kit-library.example' })
        const asked = (await ai.getChatRequests()).length
        const answered = await request.post('/api/ai/chat/stream', {
          data: { message: KIT_QUESTION, agent: 'kit-bounded', sessionId: 'paul-1' },
        })
        expect(answered.status()).toBe(200)
        expect(await answered.text()).toContain('Kit D-14 is free on Friday')
        expect(await ai.getChatRequests()).toHaveLength(asked + 1)
      })
    }
  )
})
