/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for One Agent Runtime
 *
 * Source: docs/user-stories/as-developer/ai/agents/runtime.md
 *
 * One agent, three surfaces: a person chatting with it, an automation's `ai:agent` step, and its
 * schedule. All three run the same loop: a tool call is run, never merely acknowledged. These
 * tests drive the SAME agent through every surface and assert the same effect each time.
 */

/** The app every test here boots: a CRM whose follow-up agent may create tasks. */
const crmApp = (approval?: { readonly mode: 'all' }) => ({
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'origin', type: 'single-line-text' as const },
      ],
    },
  ],
  agents: [
    {
      name: 'followup-agent',
      role: 'admin',
      systemPrompt: 'You turn customer follow-ups into tasks.',
      tools: { tables: ['tasks'], actions: ['record.create' as const] },
      schedule: { cron: '0 8 * * MON', taskPrompt: 'Create the weekly follow-up task (schedule).' },
      // Without an approval rule under test, writes run at once on every surface: a chat
      // otherwise holds them for the person's confirmation, which is not this file's subject.
      approval: approval !== undefined ? { ...approval, timeout: 3600 } : { mode: 'none' as const },
    },
  ],
  automations: [
    {
      name: 'followup',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'followupAgent',
          type: 'ai' as const,
          operator: 'agent' as const,
          props: {
            agent: 'followup-agent',
            task: 'Create the follow-up task ({{trigger.data.origin}})',
            maxSteps: 4,
          },
        },
        respondWithStepOutput('{{steps.followupAgent}}'),
      ],
    },
  ],
})

/** The tool call the model makes on every surface, named after the surface. */
const createTaskCall = (origin: 'chat' | 'automation' | 'schedule') => [
  {
    name: 'record.create',
    arguments: {
      table: 'tasks',
      fields: { title: 'Call Atelier Lumen about the Q4 quote', origin },
    },
  },
]

test.describe('US-AI-AGENTS-RUNTIME: One Agent Runtime for Chat, Automations and Schedules', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-AGENT-RUNTIME-001: The same agent creates the same record from a chat turn, an automation step and its schedule, and the model of each run receives the new record',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, executeQuery }) => {
      // GIVEN: The follow-up agent, reachable by chat, by automation and by schedule
      await startServerWithSchema(crmApp())
      await createAuthenticatedAdmin()
      await ai.seedToolCallResponse('(chat)', createTaskCall('chat'), { once: true })
      await ai.seedToolCallResponse('(automation)', createTaskCall('automation'), { once: true })
      await ai.seedToolCallResponse('(schedule)', createTaskCall('schedule'), { once: true })
      await ai.seedResponse('Call Atelier Lumen', 'The follow-up task is created.')

      // WHEN: The agent runs once on each surface
      await request.post('/api/ai/chat', {
        data: {
          message: 'Create the follow-up task (chat)',
          agent: 'followup-agent',
          sessionId: 'runtime001',
        },
      })
      await request.post('/api/automations/followup/webhook', { data: { origin: 'automation' } })
      await request.post('/api/agents/followup-agent/schedule/trigger')

      // THEN: Each surface created its task
      await expect
        .poll(async () => (await executeQuery('SELECT origin FROM tasks ORDER BY origin')).rows, {
          timeout: 10_000,
        })
        .toEqual([{ origin: 'automation' }, { origin: 'chat' }, { origin: 'schedule' }])

      // AND: Every run handed its model the created record, never an acknowledgement
      const toolResults = (await ai.getChatRequests())
        .flatMap((r) => r.messages ?? [])
        .filter((m) => m.role === 'tool')
        .map((m) => m.content)
      expect(toolResults).toHaveLength(3)
      for (const result of toolResults) {
        expect(result).toContain('Call Atelier Lumen about the Q4 quote')
        expect(result).not.toContain('acknowledged')
      }
    }
  )

  test(
    'APP-AI-AGENT-RUNTIME-002: Every tool step of an agent turn is written to the activity log with the name of the agent, the tool, and the surface that started the turn',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, executeQuery }) => {
      // GIVEN: The follow-up agent
      await startServerWithSchema(crmApp())
      await createAuthenticatedAdmin()
      await ai.seedToolCallResponse('(chat)', createTaskCall('chat'), { once: true })
      await ai.seedToolCallResponse('(automation)', createTaskCall('automation'), { once: true })
      await ai.seedResponse('Call Atelier Lumen', 'The follow-up task is created.')

      // WHEN: The agent runs from a chat turn and from an automation
      await request.post('/api/ai/chat', {
        data: {
          message: 'Create the follow-up task (chat)',
          agent: 'followup-agent',
          sessionId: 'runtime002',
        },
      })
      await request.post('/api/automations/followup/webhook', { data: { origin: 'automation' } })

      // THEN: The activity log holds one entry per tool step, naming the surface
      const logs = await executeQuery(
        "SELECT actor_type, actor_name, action, target_table, surface FROM system.ai_activity_logs WHERE actor_name = 'followup-agent' ORDER BY surface"
      )
      expect(logs.rows).toEqual([
        {
          actor_type: 'agent',
          actor_name: 'followup-agent',
          action: 'record.create',
          target_table: 'tasks',
          surface: 'automation',
        },
        {
          actor_type: 'agent',
          actor_name: 'followup-agent',
          action: 'record.create',
          target_table: 'tasks',
          surface: 'chat',
        },
      ])
    }
  )

  test(
    'APP-AI-AGENT-RUNTIME-003: An action covered by the approval rule of the agent pauses the turn on every surface, including a scheduled run, and runs only once approved',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, executeQuery }) => {
      // GIVEN: The follow-up agent, every action of which needs approval
      await startServerWithSchema(crmApp({ mode: 'all' }))
      await createAuthenticatedAdmin()
      await ai.seedToolCallResponse('(schedule)', createTaskCall('schedule'), { once: true })
      await ai.seedResponse('Call Atelier Lumen', 'The follow-up task is created.')

      // WHEN: Its schedule fires
      await request.post('/api/agents/followup-agent/schedule/trigger')

      // THEN: Nothing is written yet, and the action waits for a human
      const pending = await request.get('/api/agents/followup-agent/approvals?status=pending')
      const { approvals } = (await pending.json()) as {
        approvals: { id: string; action: string }[]
      }
      expect(approvals).toHaveLength(1)
      expect(approvals[0]?.action).toBe('record.create')
      expect((await executeQuery('SELECT id FROM tasks')).rows).toHaveLength(0)

      // WHEN: A human approves it
      await request.post(`/api/agents/followup-agent/approvals/${approvals[0]?.id}/approve`)

      // THEN: The task is created as the model asked
      await expect
        .poll(async () => (await executeQuery('SELECT title, origin FROM tasks')).rows, {
          timeout: 10_000,
        })
        .toEqual([{ title: 'Call Atelier Lumen about the Q4 quote', origin: 'schedule' }])
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-AGENT-RUNTIME-REGRESSION: one agent creates a follow-up task from chat, an automation and its schedule, logged per surface',
    { tag: ['@regression', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai, executeQuery }) => {
      // GIVEN: The follow-up agent, reachable by chat, by automation and by schedule
      await startServerWithSchema(crmApp())
      await createAuthenticatedAdmin()
      await ai.seedToolCallResponse('(chat)', createTaskCall('chat'), { once: true })
      await ai.seedToolCallResponse('(automation)', createTaskCall('automation'), { once: true })
      await ai.seedToolCallResponse('(schedule)', createTaskCall('schedule'), { once: true })
      await ai.seedResponse('Call Atelier Lumen', 'The follow-up task is created.')

      await test.step('APP-AI-AGENT-RUNTIME-001: each surface creates the task', async () => {
        await request.post('/api/ai/chat', {
          data: {
            message: 'Create the follow-up task (chat)',
            agent: 'followup-agent',
            sessionId: 'reg_runtime001',
          },
        })
        await request.post('/api/automations/followup/webhook', { data: { origin: 'automation' } })
        await request.post('/api/agents/followup-agent/schedule/trigger')
        await expect
          .poll(async () => (await executeQuery('SELECT origin FROM tasks')).rows.length, {
            timeout: 10_000,
          })
          .toBe(3)
      })

      await test.step('APP-AI-AGENT-RUNTIME-002: each tool step is logged with its surface', async () => {
        const logs = await executeQuery(
          "SELECT surface FROM system.ai_activity_logs WHERE actor_name = 'followup-agent' AND action = 'record.create' ORDER BY surface"
        )
        expect(logs.rows.map((row) => row.surface)).toEqual(['automation', 'chat', 'schedule'])
      })

      await test.step('APP-AI-AGENT-RUNTIME-003: an approval-covered scheduled run waits for a human', async () => {
        await startServerWithSchema(crmApp({ mode: 'all' }))
        await createAuthenticatedAdmin({ email: 'approver@example.com' })
        await ai.seedToolCallResponse('(schedule)', createTaskCall('schedule'), { once: true })
        await request.post('/api/agents/followup-agent/schedule/trigger')
        const { approvals } = (await (
          await request.get('/api/agents/followup-agent/approvals?status=pending')
        ).json()) as { approvals: { id: string }[] }
        expect(approvals).toHaveLength(1)
      })
    }
  )
})
