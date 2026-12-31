/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

// Stays on the spawned server: an environment variable it sets per boot (office, storage, pause or provider) does not reach the in-process server's module state.

/**
 * E2E Tests for Agent Scheduling
 *
 * Source: src/domain/models/app/agents/schedule.ts
 */

test.describe('US-AI-AGENTS-SCHEDULE: Schedule Periodic Agent Tasks', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-AGENT-SCHEDULE-001: an agent with schedule.cron is fired by the live scheduler, with no HTTP request',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai }) => {
      test.setTimeout(20_000)

      // GIVEN: An agent whose cron fires every two seconds.
      //
      // Reading `nextRunAt` back off `GET /schedule` would prove nothing: it is computed on
      // demand by `Cron.next()` inside the readback handler, and is present whether or not
      // anything is scheduled.
      //
      // The criterion says "executes at the specified interval", so the test measures an
      // EXECUTION. A six-field expression keeps the wall-clock cost bounded;
      // `AgentScheduleSchema` delegates to the same `Cron.parse` the automation trigger uses, so
      // seconds resolution is accepted here exactly as it is in
      // `APP-AUTOMATION-TRIGGER-SCHEDULE-012`.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'status', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'scheduled-agent',
            role: 'member',
            systemPrompt: 'You triage tickets.',
            tools: { tables: ['tickets'], actions: ['record.read', 'record.update'] },
            schedule: {
              cron: '*/2 * * * * *',
              timezone: 'UTC',
              taskPrompt: 'Check for new unassigned tickets and triage them.',
            },
          },
        ],
      })
      await ai.seedResponse('triage', 'Triaging tickets.')

      // Control: the app really booted and really registered this schedule, so a
      // silent AI mock below means "never fired" rather than "never configured".
      await createAuthenticatedMember({ email: 'member@example.com' })
      const readback = await request.get('/api/agents/scheduled-agent/schedule')
      expect(readback.status()).toBe(200)
      expect(((await readback.json()) as { cron: string }).cron).toBe('*/2 * * * * *')

      // WHEN: We wait, and issue NO request that could trigger the agent
      const requests = await ai.waitForChatRequest({ minCount: 1, timeoutMs: 12_000 })

      // THEN: The scheduler ran the task on its own, sending the taskPrompt
      // verbatim as the user message
      expect(requests.length).toBeGreaterThan(0)
      expect(requests[0]!.userMessage).toBe('Check for new unassigned tickets and triage them.')
    }
  )

  test(
    'APP-AI-AGENT-SCHEDULE-002: schedule.cron must be a valid 5-field cron expression',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An agent with a valid 5-field cron expression

      // WHEN: Server starts with this valid cron
      // THEN: No validation error occurs
      await expect(
        startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          agents: [
            {
              name: 'valid-cron-agent',
              role: 'member',
              systemPrompt: 'Valid cron agent.',
              schedule: {
                cron: '0 9 * * MON',
                taskPrompt: 'Run every Monday at 9AM.',
              },
            },
          ],
        })
      ).resolves.not.toThrow()
    }
  )

  test(
    'APP-AI-AGENT-SCHEDULE-003: Invalid cron expression causes schema validation error',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An agent with an invalid cron expression

      // WHEN: Server starts with this invalid cron
      // THEN: Schema validation fails
      await expect(
        startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          agents: [
            {
              name: 'bad-cron-agent',
              role: 'member',
              systemPrompt: 'Bad cron agent.',
              schedule: {
                cron: 'not-a-cron-expression',
                taskPrompt: 'Invalid cron.',
              },
            },
          ],
        })
      ).rejects.toThrow(/cron|invalid/)
    }
  )

  test(
    'APP-AI-AGENT-SCHEDULE-004: schedule.timezone must be a valid IANA timezone identifier',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An agent with an invalid timezone

      // WHEN: Server starts with this invalid timezone
      // THEN: Schema validation fails
      await expect(
        startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
          agents: [
            {
              name: 'bad-tz-agent',
              role: 'member',
              systemPrompt: 'Bad timezone agent.',
              schedule: {
                cron: '0 9 * * *',
                timezone: 'Mars/Olympus',
                taskPrompt: 'Invalid timezone.',
              },
            },
          ],
        })
      ).rejects.toThrow(/timezone|IANA/)
    }
  )

  test(
    'APP-AI-AGENT-SCHEDULE-005: schedule.timezone defaults to UTC when not specified',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request }) => {
      // GIVEN: An agent with a schedule but no explicit timezone
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        agents: [
          {
            name: 'utc-default-agent',
            role: 'member',
            systemPrompt: 'UTC default agent.',
            schedule: {
              cron: '0 9 * * *',
              taskPrompt: 'Run at 9AM UTC by default.',
            },
          },
        ],
      })

      // WHEN: A signed-in caller queries the agent schedule. The readback serves
      // the agent's `taskPrompt`, which is prompt material, so it carries the
      // same trigger gate as the rest of the agent surface
      // (APP-AI-AGENT-PERMS-018).
      await createAuthenticatedMember({ email: 'member@example.com' })
      const response = await request.get('/api/agents/utc-default-agent/schedule')

      // THEN: The timezone defaults to UTC
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.timezone).toBe('UTC')
    }
  )

  test(
    'APP-AI-AGENT-SCHEDULE-006: schedule.taskPrompt is sent to the LLM as the user message for each scheduled execution',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai }) => {
      // GIVEN: An agent with a specific taskPrompt
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'status', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'prompted-agent',
            role: 'member',
            systemPrompt: 'You triage tickets.',
            tools: { tables: ['tickets'], actions: ['record.read'] },
            schedule: {
              cron: '*/15 * * * *',
              taskPrompt: 'Check for unassigned tickets and triage them by priority.',
            },
          },
        ],
      })
      await ai.seedResponse('triage', 'Triaging tickets by priority.')

      // WHEN: A signed-in caller manually triggers the scheduled task. The
      // trigger is an invocation surface and is gated (APP-AI-AGENT-PERMS-015),
      // so this test says nothing about anonymous access — that is pinned by the
      // permissions specs.
      await createAuthenticatedMember({ email: 'member@example.com' })
      await request.post('/api/agents/prompted-agent/schedule/trigger')

      // THEN: The taskPrompt is sent as the user message to the LLM
      const requests = await ai.getRequests()
      expect(requests[0]!.userMessage).toBe(
        'Check for unassigned tickets and triage them by priority.'
      )
    }
  )

  test(
    'APP-AI-AGENT-SCHEDULE-007: Disabled agents (enabled: false) skip scheduled executions',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request }) => {
      // GIVEN: A disabled agent with a schedule
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        agents: [
          {
            name: 'disabled-scheduled',
            role: 'member',
            systemPrompt: 'Disabled scheduled agent.',
            enabled: false,
            schedule: {
              cron: '* * * * *',
              taskPrompt: 'Should not execute.',
            },
          },
        ],
      })

      // WHEN: A signed-in caller attempts to trigger the disabled agent's
      // schedule. Authenticated deliberately: the 403 below must be attributable
      // to `enabled: false` and not to the trigger gate, which would also refuse
      // an anonymous caller — with a different status.
      await createAuthenticatedMember({ email: 'member@example.com' })
      const response = await request.post('/api/agents/disabled-scheduled/schedule/trigger')

      // THEN: The trigger is rejected because the agent is disabled
      // 403 OK: `enabled: false` is an operational state, not an identity decision. The caller already cleared the trigger gate, and the agent's existence is not a secret from them, so there is nothing for a 404 to withhold.
      expect(response.status()).toBe(403)
    }
  )

  test(
    'APP-AI-AGENT-SCHEDULE-008: A scheduled run pauses on the tool call its approval rule covers, and writes nothing until approved',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai, executeQuery }) => {
      // GIVEN: A scheduled agent whose approval rule covers every action it may
      // take. Approval is per TOOL CALL on every surface: the run itself starts
      // at once, and only the action the model asks for waits for a human.
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'status', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'approved-scheduled',
            role: 'member',
            systemPrompt: 'Approved scheduled agent.',
            tools: { tables: ['tickets'], actions: ['record.update'] },
            approval: { mode: 'all', timeout: 3600 },
            schedule: {
              cron: '0 2 * * *',
              taskPrompt: 'Archive old tickets.',
            },
          },
        ],
      })
      await executeQuery("INSERT INTO tickets (id, status) VALUES (1, 'open')")
      // The model answers the task by asking to archive ticket 1.
      await ai.seedToolCallResponse(
        'Archive old tickets',
        [
          {
            name: 'record.update',
            arguments: { table: 'tickets', id: 1, fields: { status: 'archived' } },
          },
        ],
        { once: true }
      )

      // WHEN: A signed-in caller triggers the scheduled task
      await createAuthenticatedMember({ email: 'member@example.com' })
      const response = await request.post('/api/agents/approved-scheduled/schedule/trigger')

      // THEN: The run is answered as waiting for approval
      expect(response.status()).toBe(202)
      const body = await response.json()
      expect(body.status).toBe('pending_approval')

      // AND: The pending approval is named after the tool call that waits
      const pending = await request.get('/api/agents/approved-scheduled/approvals?status=pending')
      expect(pending.status()).toBe(200)
      const { approvals } = (await pending.json()) as { approvals: { action: string }[] }
      expect(approvals).toHaveLength(1)
      expect(approvals[0]?.action).toBe('record.update')

      // AND: Nothing was written yet
      const ticket = await executeQuery('SELECT status FROM tickets WHERE id = 1')
      expect(ticket.rows[0].status).toBe('open')
    }
  )

  // ── The manual trigger passes every gate /execute enforces ──
  //
  // `handleTriggerSchedule` is a second path to the same LLM under the same agent identity, so it
  // holds the pre-flight gates `handleExecute` holds: the provider check, the rate limit, the
  // concurrency and action budgets, and the token count. These gates are independent of the
  // trigger grant: every test below calls as an AUTHENTICATED caller.

  test(
    'APP-AI-AGENT-SCHEDULE-009: the manual trigger degrades to 503 when no AI provider is configured, like /execute',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, executeQuery }) => {
      // GIVEN: An agent with a schedule, on a server booted with no AI provider. DEC-057 makes
      // such an agent INERT — declared and discoverable but not runnable — and the manual trigger
      // honours that with a 503, as `handleExecute` does.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          agents: [
            {
              name: 'inert-scheduled',
              role: 'member',
              systemPrompt: 'You archive tickets.',
              schedule: { cron: '0 2 * * *', taskPrompt: 'Archive old tickets.' },
            },
          ],
        },
        { useAi: false }
      )

      // WHEN: A signed-in caller trips the manual trigger
      await createAuthenticatedMember({ email: 'member@example.com' })
      const response = await request.post('/api/agents/inert-scheduled/schedule/trigger')

      // THEN: The route degrades gracefully instead of claiming success
      expect(response.status()).toBe(503)

      // AND: No run was recorded: a run that never reached a provider is not work done.
      const logged = await executeQuery(
        "SELECT count(*) AS n FROM system.ai_activity_logs WHERE actor_name = 'inert-scheduled'"
      )
      expect(Number(logged.rows[0].n)).toBe(0)
    }
  )

  test(
    'APP-AI-AGENT-SCHEDULE-010: the manual trigger is subject to the per-agent action rate limit',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai }) => {
      test.setTimeout(30_000)

      // GIVEN: A `viewer` agent, whose role-proportional ceiling in `agent-rate-limit.ts` is 10
      // actions per rolling minute — the same limiter `checkExecutionGates` applies to `/execute`
      // (APP-AI-AGENT-CROSS-005), and that the manual trigger consults too.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        agents: [
          {
            name: 'throttled-scheduled',
            role: 'viewer',
            systemPrompt: 'You summarise.',
            schedule: { cron: '0 6 * * *', taskPrompt: 'Summarise yesterday.' },
          },
        ],
      })
      await ai.seedResponse('Summarise', 'Summarised.')
      await createAuthenticatedMember({ email: 'member@example.com' })

      // WHEN: The trigger is tripped eleven times in a row
      const statuses: number[] = []
      for (const _attempt of Array.from({ length: 11 })) {
        const response = await request.post('/api/agents/throttled-scheduled/schedule/trigger')
        statuses.push(response.status())
      }

      // THEN: The first ten run and the eleventh is throttled with a Retry-After
      expect(statuses.slice(0, 10)).toEqual([200, 200, 200, 200, 200, 200, 200, 200, 200, 200])
      expect(statuses[10]).toBe(429)

      // AND: the throttled attempt performed no LLM round-trip — a 429 that
      // still called the provider would leave the cost the limit exists to cap.
      expect(await ai.getChatRequests()).toHaveLength(10)
    }
  )

  test(
    'APP-AI-AGENT-SCHEDULE-011: the manual trigger honours the agent limits.maxActionsPerMinute budget',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, ai }) => {
      // GIVEN: An `admin` agent — so the role-proportional ceiling of 60 in
      // APP-AI-AGENT-SCHEDULE-010 cannot be what refuses the third call — carrying an explicit
      // two-action budget. `/execute` answers 202 `queued` past that budget
      // (APP-AI-AGENT-LIMITS-001), and so does the manual trigger. The caller is an admin: only a
      // person at or above the agent's role may start its run by hand
      // (APP-AI-AGENT-SCHEDULE-017), so the budget is the only thing left that can refuse the
      // third call.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        agents: [
          {
            name: 'budgeted-scheduled',
            role: 'admin',
            systemPrompt: 'You reconcile.',
            limits: { maxActionsPerMinute: 2 },
            schedule: { cron: '0 7 * * *', taskPrompt: 'Reconcile yesterday.' },
          },
        ],
      })
      await ai.seedResponse('Reconcile', 'Reconciled.')
      await createAuthenticatedAdmin({ email: 'admin@example.com' })

      // WHEN: The trigger is tripped three times
      const first = await request.post('/api/agents/budgeted-scheduled/schedule/trigger')
      const second = await request.post('/api/agents/budgeted-scheduled/schedule/trigger')
      const third = await request.post('/api/agents/budgeted-scheduled/schedule/trigger')

      // THEN: The budget is spent after two, and the third is deferred
      expect(first.status()).toBe(200)
      expect(second.status()).toBe(200)
      expect(third.status()).toBe(202)
      expect(((await third.json()) as { status: string }).status).toBe('queued')

      // AND: the deferred call reached no provider
      expect(await ai.getChatRequests()).toHaveLength(2)
    }
  )

  test(
    'APP-AI-AGENT-SCHEDULE-012: a scheduled run is charged to the agent daily token budget',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai }) => {
      // GIVEN: An agent with a schedule. The tokens a scheduled run costs count toward the
      // agent's day like any other run's: `GET /usage` reads them, and `maxTokensPerDay` holds
      // them.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        agents: [
          {
            name: 'metered-scheduled',
            role: 'member',
            systemPrompt: 'You report.',
            schedule: { cron: '0 8 * * *', taskPrompt: 'Report yesterday numbers.' },
          },
        ],
      })
      await ai.seedResponse('Report', 'Reported.')
      await createAuthenticatedMember({ email: 'member@example.com' })

      // Control: the counter starts at zero, so the increase below is an
      // increase and not a pre-existing value.
      const before = await request.get('/api/agents/metered-scheduled/usage')
      expect(before.status()).toBe(200)
      expect(((await before.json()) as { tokensUsedToday: number }).tokensUsedToday).toBe(0)

      // WHEN: The scheduled task runs once
      const trigger = await request.post('/api/agents/metered-scheduled/schedule/trigger')
      expect(trigger.status()).toBe(200)
      // Control: the round-trip genuinely happened, so a flat counter below
      // means "not charged" rather than "nothing to charge".
      expect(await ai.getChatRequests()).toHaveLength(1)

      // THEN: The day's counter reflects the tokens the run consumed
      const after = await request.get('/api/agents/metered-scheduled/usage')
      const usage = (await after.json()) as { tokensUsedToday: number }
      expect(usage.tokensUsedToday).toBeGreaterThan(0)
    }
  )

  // ── The scheduler itself ──
  //
  // `agent.schedule.cron` fires IN-PROCESS — the way `registerAccountPurgeScheduler` calls
  // `purgeDueAccounts` directly — never over loopback HTTP. APP-AI-AGENT-SCHEDULE-015 is what
  // pins that: a loopback caller would be refused by the agent's own trigger gate.

  test(
    'APP-AI-AGENT-SCHEDULE-013: a cron-fired run appears in activity monitoring as the agent',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, ai, executeQuery }) => {
      test.setTimeout(20_000)

      // GIVEN: An agent firing every two seconds
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        agents: [
          {
            name: 'logged-scheduled',
            role: 'member',
            systemPrompt: 'You sweep.',
            schedule: { cron: '*/2 * * * * *', taskPrompt: 'Sweep stale rows.' },
          },
        ],
      })
      await ai.seedResponse('Sweep', 'Swept.')

      // WHEN: The scheduler fires on its own
      await ai.waitForChatRequest({ minCount: 1, timeoutMs: 12_000 })

      // THEN: The run is attributed to the agent on the AI-monitoring feed, with
      // the same `actor_type` / `action` shape the manual trigger writes — an
      // operator must be able to tell that the work happened, and by whom.
      // The mock records the model call when it ARRIVES; the activity row is
      // written once the turn has its answer, so it is polled, not read once.
      const readLogged = () =>
        executeQuery(
          `SELECT actor_type, action FROM system.ai_activity_logs
           WHERE actor_name = 'logged-scheduled' ORDER BY created_at DESC LIMIT 1`
        )
      await expect.poll(async () => (await readLogged()).rowCount).toBeGreaterThan(0)
      const logged = await readLogged()
      expect(logged.rows[0].actor_type).toBe('agent')
      expect(logged.rows[0].action).toBe('agent.scheduled')
    }
  )

  test(
    'APP-AI-AGENT-SCHEDULE-014: the scheduler never fires a disabled agent',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, ai }) => {
      test.setTimeout(20_000)

      // GIVEN: Two agents on the same two-second cron — one enabled, one not.
      // The enabled one is the positive control: without it, "the mock recorded
      // nothing for the disabled agent" would also be satisfied by a scheduler
      // that never started.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        agents: [
          {
            name: 'live-sweeper',
            role: 'member',
            systemPrompt: 'You sweep.',
            schedule: { cron: '*/2 * * * * *', taskPrompt: 'ENABLED sweep stale rows.' },
          },
          {
            name: 'paused-sweeper',
            role: 'member',
            systemPrompt: 'You sweep.',
            enabled: false,
            schedule: { cron: '*/2 * * * * *', taskPrompt: 'DISABLED sweep stale rows.' },
          },
        ],
      })
      await ai.seedResponse('sweep', 'Swept.')

      // WHEN: The scheduler runs for several ticks
      await ai.waitForChatRequest({ minCount: 2, timeoutMs: 12_000 })

      // THEN: Every recorded round-trip belongs to the enabled agent
      const prompts = (await ai.getChatRequests()).map((r) => r.userMessage ?? '')
      expect(prompts.length).toBeGreaterThanOrEqual(2)
      expect(prompts.every((prompt) => prompt === 'ENABLED sweep stale rows.')).toBe(true)
      expect(prompts).not.toContain('DISABLED sweep stale rows.')
    }
  )

  test(
    'APP-AI-AGENT-SCHEDULE-015: the scheduler runs in-process under the agent identity, not as an external caller',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, ai }) => {
      test.setTimeout(20_000)

      // GIVEN: A scheduled agent restricted to `trigger: ['admin']`.
      //
      // This is the observable that separates the two possible implementations.
      // `permissions.trigger` governs EXTERNAL invocation
      // (APP-AI-AGENT-PERMS-014/-016); a cron fire is not a caller and must not
      // be subject to it. A scheduler that posted to its own
      // `/schedule/trigger` over loopback would arrive with no session and be
      // refused by the very gate the agent declares — so a scheduled run
      // reaching the provider here is proof the invocation is in-process, the
      // way `registerAccountPurgeScheduler` calls `purgeDueAccounts` directly.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        agents: [
          {
            name: 'restricted-sweeper',
            role: 'admin',
            systemPrompt: 'You reconcile the ledger.',
            permissions: { type: 'agent', trigger: ['admin'] },
            schedule: { cron: '*/2 * * * * *', taskPrompt: 'Reconcile the ledger.' },
          },
        ],
      })
      await ai.seedResponse('Reconcile', 'Reconciled.')

      // WHEN: The scheduler fires
      const requests = await ai.waitForChatRequest({ minCount: 1, timeoutMs: 12_000 })

      // THEN: The run happened, carrying this agent's own prompt
      expect(requests.length).toBeGreaterThan(0)
      expect(requests[0]!.userMessage).toBe('Reconcile the ledger.')
      expect(requests[0]!.systemPrompt).toContain('You reconcile the ledger.')
    }
  )

  test(
    'APP-AI-AGENT-SCHEDULE-016: agent schedules are torn down on restart, leaving no zombie timer',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, ai }) => {
      test.setTimeout(30_000)

      // GIVEN: A fast-firing scheduled agent.
      //
      // Mirrors `APP-AUTOMATION-TRIGGER-SCHEDULE-013`. A scheduler that registers on boot without
      // disposing the previous registration leaks a timer per restart — invisible in production
      // until an agent starts firing several times per interval and burning provider budget.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        agents: [
          {
            name: 'lifecycle-sweeper',
            role: 'member',
            systemPrompt: 'You sweep.',
            schedule: { cron: '*/2 * * * * *', taskPrompt: 'Lifecycle sweep.' },
          },
        ],
      })
      await ai.seedResponse('Lifecycle', 'Swept.')
      // The schedule fires at least once, so the teardown assertion below has something to stop.
      await ai.waitForChatRequest({ minCount: 1, timeoutMs: 12_000 })

      // WHEN: The server is restarted with a config declaring no schedule at all
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        agents: [{ name: 'lifecycle-sweeper', role: 'member', systemPrompt: 'You sweep.' }],
      })
      await ai.clearRequests()

      // THEN: Nothing fires any more. A leaked timer from the first boot would
      // keep appending round-trips against the rebuilt server.
      await new Promise((resolve) => setTimeout(resolve, 6000))
      expect(await ai.getChatRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-AGENT-SCHEDULE-017: a person whose role is below the agent role cannot start its scheduled run by hand: a viewer is answered as for an undeclared agent, and nothing runs',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedViewer,
      createAuthenticatedMember,
      signIn,
      request,
      ai,
      executeQuery,
    }) => {
      // GIVEN: A member-role agent that closes stale tickets every night, a viewer
      // and a member of the help desk, and one open ticket
      await startServerWithSchema({
        name: 'help-desk',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'status', type: 'single-line-text' },
            ],
          },
        ],
        agents: [
          {
            name: 'night-closer',
            role: 'member',
            systemPrompt: 'You close tickets nobody answered for thirty days.',
            tools: { tables: ['tickets'], actions: ['record.read', 'record.update'] },
            schedule: { cron: '0 3 * * *', taskPrompt: 'Close the stale tickets.' },
          },
        ],
      })
      await executeQuery(
        "INSERT INTO tickets (title, status) VALUES ('VPN drops at night', 'open')"
      )
      await ai.seedResponse('stale', 'No stale ticket today.')
      await createAuthenticatedMember({
        email: 'malik.haddad@help-desk.test',
        password: 'Pass123!',
      })
      await createAuthenticatedViewer({ email: 'ruth.okafor@help-desk.test', password: 'Pass123!' })

      // WHEN: Ruth, a viewer, starts the nightly run by hand
      const byViewer = await request.post('/api/agents/night-closer/schedule/trigger')

      // THEN: She is answered exactly as for an agent the app never declared
      const undeclared = await request.post('/api/agents/no-such-agent/schedule/trigger')
      expect(byViewer.status()).toBe(404)
      expect(await byViewer.json()).toEqual(await undeclared.json())

      // AND: The run never reached the model
      expect(await ai.getChatRequests()).toHaveLength(0)

      // WHEN (control): Malik, a member, starts the same run
      await signIn({ email: 'malik.haddad@help-desk.test', password: 'Pass123!' })
      const byMember = await request.post('/api/agents/night-closer/schedule/trigger')

      // THEN (control): it runs, and the model is asked the task once
      expect(byMember.status()).toBe(200)
      expect(await ai.getChatRequests()).toHaveLength(1)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-AGENT-SCHEDULE-REGRESSION: user can complete full agent scheduling workflow',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signIn,
      request,
      ai,
      executeQuery,
    }) => {
      // GIVEN: Consolidated schedule configuration
      test.setTimeout(150_000)

      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          { id: 1, name: 'tickets', fields: [{ id: 1, name: 'status', type: 'single-line-text' }] },
        ],
        agents: [
          {
            name: 'cron-agent',
            role: 'member',
            systemPrompt: 'Cron agent.',
            tools: { tables: ['tickets'], actions: ['record.read'] },
            schedule: {
              cron: '*/15 * * * *',
              taskPrompt: 'Triage tickets by priority.',
            },
          },
          {
            name: 'approved-scheduled',
            role: 'member',
            systemPrompt: 'Approved scheduled agent.',
            tools: { tables: ['tickets'], actions: ['record.update'] },
            approval: { mode: 'all', timeout: 3600 },
            schedule: {
              cron: '0 2 * * *',
              taskPrompt: 'Archive old tickets.',
            },
          },
          {
            name: 'disabled-cron-agent',
            role: 'member',
            systemPrompt: 'Disabled cron agent.',
            enabled: false,
            schedule: {
              cron: '0 9 * * *',
              taskPrompt: 'Should not run.',
            },
          },
        ],
      })
      await ai.seedResponse('triage', 'Triaging.')
      // Every agent surface touched below — the schedule readback and the manual
      // trigger alike — is gated by `permissions.trigger`
      // (APP-AI-AGENT-PERMS-015 / -018), so the whole workflow runs signed in.
      await createAuthenticatedMember({ email: 'member@example.com' })

      await test.step('APP-AI-AGENT-SCHEDULE-001: schedule is registered with next run time (live firing covered in @spec)', async () => {
        const response = await request.get('/api/agents/cron-agent/schedule')
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.cron).toBe('*/15 * * * *')
        // `nextRunAt` is a readback of a computed value, not evidence that
        // anything fires — the firing itself is asserted by the @spec test and
        // by APP-AI-AGENT-SCHEDULE-REGRESSION-2.
        expect(body.nextRunAt).toBeDefined()
      })

      await test.step('APP-AI-AGENT-SCHEDULE-002: cron must be valid 5-field expression (tested in @spec)', async () => {
        // Agent with valid 5-field cron was accepted — verify cron value
        const response = await request.get('/api/agents/cron-agent/schedule')
        const body = await response.json()
        expect(body.cron).toBe('*/15 * * * *')
      })

      await test.step('APP-AI-AGENT-SCHEDULE-003: invalid cron causes validation error (tested in @spec)', async () => {
        // All configured agents have valid crons — verify they exist
        const response = await request.get('/api/agents/cron-agent/schedule')
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AI-AGENT-SCHEDULE-004: invalid timezone causes validation error (tested in @spec)', async () => {
        // Agent without explicit timezone defaults to UTC (no invalid timezone)
        const response = await request.get('/api/agents/cron-agent/schedule')
        const body = await response.json()
        expect(body.timezone).toBe('UTC')
      })

      await test.step('APP-AI-AGENT-SCHEDULE-005: timezone defaults to UTC', async () => {
        const response = await request.get('/api/agents/cron-agent/schedule')
        const body = await response.json()
        expect(body.timezone).toBe('UTC')
      })

      await test.step('APP-AI-AGENT-SCHEDULE-006: taskPrompt sent as user message', async () => {
        await request.post('/api/agents/cron-agent/schedule/trigger')
        const requests = await ai.getRequests()
        expect(requests[0]!.userMessage).toBe('Triage tickets by priority.')
      })

      await test.step('APP-AI-AGENT-SCHEDULE-007: disabled agents skip scheduled execution', async () => {
        const response = await request.post('/api/agents/disabled-cron-agent/schedule/trigger')
        // 403 OK: `enabled: false` is an operational state, not an identity decision. The caller already cleared the trigger gate, and the agent's existence is not a secret from them, so there is nothing for a 404 to withhold.
        expect(response.status()).toBe(403)
      })

      await test.step('APP-AI-AGENT-SCHEDULE-008: a scheduled run pauses on the tool call its approval rule covers', async () => {
        await executeQuery("INSERT INTO tickets (id, status) VALUES (1, 'open')")
        await ai.seedToolCallResponse(
          'Archive old tickets',
          [
            {
              name: 'record.update',
              arguments: { table: 'tickets', id: 1, fields: { status: 'archived' } },
            },
          ],
          { once: true }
        )
        const response = await request.post('/api/agents/approved-scheduled/schedule/trigger')
        expect(response.status()).toBe(202)
        expect((await response.json()).status).toBe('pending_approval')
        const { approvals } = (await (
          await request.get('/api/agents/approved-scheduled/approvals?status=pending')
        ).json()) as { approvals: { action: string }[] }
        expect(approvals.map((approval) => approval.action)).toEqual(['record.update'])
        const ticket = await executeQuery('SELECT status FROM tickets WHERE id = 1')
        expect(ticket.rows[0].status).toBe('open')
      })

      // ── Story 2: APP-AI-AGENT-SCHEDULE-REGRESSION-2
      {
        await test.step('APP-AI-AGENT-SCHEDULE-REGRESSION-2: an operator can rely on scheduled agents firing on their own, and on the manual trigger obeying the same limits as /execute', async () => {
          await ai.reset()

          // GIVEN: An app whose manual trigger surface is exercised first, on agents
          // with no fast-firing cron — so the round-trip counts asserted below can
          // only come from the trigger calls this test makes.
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              agents: [
                {
                  name: 'throttled-scheduled',
                  role: 'viewer',
                  systemPrompt: 'You summarise.',
                  schedule: { cron: '0 6 * * *', taskPrompt: 'Summarise yesterday.' },
                },
                {
                  name: 'budgeted-scheduled',
                  role: 'admin',
                  systemPrompt: 'You reconcile.',
                  limits: { maxActionsPerMinute: 2 },
                  schedule: { cron: '0 7 * * *', taskPrompt: 'Reconcile yesterday.' },
                },
                {
                  name: 'metered-scheduled',
                  role: 'member',
                  systemPrompt: 'You report.',
                  schedule: { cron: '0 8 * * *', taskPrompt: 'Report yesterday numbers.' },
                },
              ],
            },
            { freshDatabase: true }
          )
          await ai.seedResponse('Summarise', 'Summarised.')
          await ai.seedResponse('Reconcile', 'Reconciled.')
          await ai.seedResponse('Report', 'Reported.')
          // An admin drives the three triggers below: it sits at or above every
          // agent's role here (viewer, admin, member), so the role gate of
          // APP-AI-AGENT-SCHEDULE-017 lets each through and only the limits
          // under test can refuse a call. The rate ceiling and the daily
          // counter are the agent's, not the caller's.
          await createAuthenticatedAdmin({ email: 'admin@example.com' })
        })

        await test.step('APP-AI-AGENT-SCHEDULE-010: the manual trigger honours the per-agent action rate limit', async () => {
          const statuses: number[] = []
          for (const _attempt of Array.from({ length: 11 })) {
            const response = await request.post('/api/agents/throttled-scheduled/schedule/trigger')
            statuses.push(response.status())
          }
          expect(statuses.slice(0, 10)).toEqual([200, 200, 200, 200, 200, 200, 200, 200, 200, 200])
          expect(statuses[10]).toBe(429)
          expect(await ai.getChatRequests()).toHaveLength(10)
        })

        await test.step('APP-AI-AGENT-SCHEDULE-011: the manual trigger honours limits.maxActionsPerMinute', async () => {
          const before = (await ai.getChatRequests()).length
          const first = await request.post('/api/agents/budgeted-scheduled/schedule/trigger')
          const second = await request.post('/api/agents/budgeted-scheduled/schedule/trigger')
          const third = await request.post('/api/agents/budgeted-scheduled/schedule/trigger')
          expect(first.status()).toBe(200)
          expect(second.status()).toBe(200)
          expect(third.status()).toBe(202)
          expect(await ai.getChatRequests()).toHaveLength(before + 2)
        })

        await test.step('APP-AI-AGENT-SCHEDULE-012: a scheduled run is charged to the daily token budget', async () => {
          const before = await request.get('/api/agents/metered-scheduled/usage')
          expect(((await before.json()) as { tokensUsedToday: number }).tokensUsedToday).toBe(0)
          const trigger = await request.post('/api/agents/metered-scheduled/schedule/trigger')
          expect(trigger.status()).toBe(200)
          const after = await request.get('/api/agents/metered-scheduled/usage')
          expect(
            ((await after.json()) as { tokensUsedToday: number }).tokensUsedToday
          ).toBeGreaterThan(0)
        })

        // WHEN: The same app is booted with no AI provider at all
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            agents: [
              {
                name: 'inert-scheduled',
                role: 'member',
                systemPrompt: 'You archive tickets.',
                schedule: { cron: '0 2 * * *', taskPrompt: 'Archive old tickets.' },
              },
            ],
          },
          { useAi: false }
        )
        // A distinct address: the reboot rebuilds the server but not the database,
        // so `member@example.com` from the first boot is still on `auth.user` and
        // signing that identity up a second time is a 422.
        await createAuthenticatedMember({ email: 'inert-member@example.com' })

        await test.step('APP-AI-AGENT-SCHEDULE-009: the manual trigger degrades to 503 when the agent is inert', async () => {
          const response = await request.post('/api/agents/inert-scheduled/schedule/trigger')
          expect(response.status()).toBe(503)
          const logged = await executeQuery(
            "SELECT count(*) AS n FROM system.ai_activity_logs WHERE actor_name = 'inert-scheduled'"
          )
          expect(Number(logged.rows[0].n)).toBe(0)
        })

        // WHEN: The app is rebooted with fast-firing schedules and the AI mock back
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          agents: [
            {
              name: 'live-sweeper',
              role: 'member',
              systemPrompt: 'You sweep.',
              schedule: { cron: '*/2 * * * * *', taskPrompt: 'ENABLED sweep stale rows.' },
            },
            {
              name: 'paused-sweeper',
              role: 'member',
              systemPrompt: 'You sweep.',
              enabled: false,
              schedule: { cron: '*/2 * * * * *', taskPrompt: 'DISABLED sweep stale rows.' },
            },
            {
              name: 'restricted-sweeper',
              role: 'admin',
              systemPrompt: 'You reconcile the ledger.',
              permissions: { type: 'agent', trigger: ['admin'] },
              schedule: { cron: '*/2 * * * * *', taskPrompt: 'Reconcile the ledger.' },
            },
          ],
        })
        await ai.seedResponse('sweep', 'Swept.')
        await ai.seedResponse('Reconcile', 'Reconciled.')
        await ai.clearRequests()

        await test.step('APP-AI-AGENT-SCHEDULE-001: the live scheduler fires with no HTTP request', async () => {
          const requests = await ai.waitForChatRequest({ minCount: 1, timeoutMs: 12_000 })
          expect(requests.length).toBeGreaterThan(0)
        })

        await test.step('APP-AI-AGENT-SCHEDULE-013: a cron-fired run appears in activity monitoring as the agent', async () => {
          // 001 saw the model call ARRIVE at the mock; the activity row is
          // written once the turn has its answer, so it is polled, not read once.
          const sweeperLogSql = `SELECT actor_type, action FROM system.ai_activity_logs
             WHERE actor_name = 'live-sweeper' ORDER BY created_at DESC LIMIT 1`
          await expect
            .poll(async () => (await executeQuery(sweeperLogSql)).rowCount)
            .toBeGreaterThan(0)
          const logged = await executeQuery(sweeperLogSql)
          expect(logged.rows[0].actor_type).toBe('agent')
          expect(logged.rows[0].action).toBe('agent.scheduled')
        })

        await test.step('APP-AI-AGENT-SCHEDULE-014: the scheduler never fires a disabled agent', async () => {
          const prompts = (await ai.getChatRequests()).map((r) => r.userMessage ?? '')
          expect(prompts).not.toContain('DISABLED sweep stale rows.')
        })

        await test.step('APP-AI-AGENT-SCHEDULE-015: the scheduler runs in-process under the agent identity', async () => {
          // `restricted-sweeper` declares `trigger: ['admin']`. A scheduler that
          // posted to its own HTTP surface would arrive with no session and be
          // refused, so seeing its taskPrompt at the provider is the proof.
          const requests = await ai.waitForChatRequest({ minCount: 2, timeoutMs: 12_000 })
          expect(requests.map((r) => r.userMessage ?? '')).toContain('Reconcile the ledger.')
        })

        await test.step('APP-AI-AGENT-SCHEDULE-016: schedules are torn down on restart', async () => {
          await startServerWithSchema({
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            agents: [{ name: 'live-sweeper', role: 'member', systemPrompt: 'You sweep.' }],
          })
          await ai.clearRequests()
          await new Promise((resolve) => setTimeout(resolve, 6000))
          expect(await ai.getChatRequests()).toHaveLength(0)
        })

        await test.step('APP-AI-AGENT-SCHEDULE-017: a role below the agent role cannot start its run by hand', async () => {
          await startServerWithSchema(
            {
              name: 'help-desk',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'tickets',
                  fields: [
                    { id: 1, name: 'title', type: 'single-line-text' },
                    { id: 2, name: 'status', type: 'single-line-text' },
                  ],
                },
              ],
              agents: [
                {
                  name: 'night-closer',
                  role: 'member',
                  systemPrompt: 'You close tickets nobody answered for thirty days.',
                  tools: { tables: ['tickets'], actions: ['record.read', 'record.update'] },
                  schedule: { cron: '0 3 * * *', taskPrompt: 'Close the stale tickets.' },
                },
              ],
            },
            { freshDatabase: true }
          )
          await ai.seedResponse('stale', 'No stale ticket today.')
          await ai.clearRequests()
          await createAuthenticatedMember({
            email: 'malik.haddad@help-desk.test',
            password: 'Pass123!',
          })
          await createAuthenticatedViewer({
            email: 'ruth.okafor@help-desk.test',
            password: 'Pass123!',
          })
          const byViewer = await request.post('/api/agents/night-closer/schedule/trigger')
          const undeclared = await request.post('/api/agents/no-such-agent/schedule/trigger')
          expect(byViewer.status()).toBe(404)
          expect(await byViewer.json()).toEqual(await undeclared.json())
          expect(await ai.getChatRequests()).toHaveLength(0)
          await signIn({ email: 'malik.haddad@help-desk.test', password: 'Pass123!' })
          const byMember = await request.post('/api/agents/night-closer/schedule/trigger')
          expect(byMember.status()).toBe(200)
          expect(await ai.getChatRequests()).toHaveLength(1)
        })
      }
    }
  )
})
