/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { countRunsByName, expect, findRunSteps, getLatestRunByName, test } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Partial Failure Recovery
 *
 * User Story: US-AUTOMATIONS-RETRY-AND-FAILURE-006
 *
 * When an automation fails mid-pipeline, completed steps are preserved,
 * skipped steps are marked, and replay resumes from the failure point.
 */

test.describe('US-AUTOMATIONS-RETRY-AND-FAILURE-006: Partial Failure Recovery', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-AUTOMATION-RETRY-012: when action N fails actions before N show completed and actions after N show skipped',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An automation with 5 actions where action 3 fails
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'steps',
            fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'partial-fail',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'step1',
                type: 'record',
                operator: 'create',
                props: { table: 'steps', data: { name: 'step1' } },
              },
              {
                name: 'step2',
                type: 'record',
                operator: 'create',
                props: { table: 'steps', data: { name: 'step2' } },
              },
              {
                name: 'step3_fails',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute() { throw new Error("Step 3 broke") }',
                },
              },
              {
                name: 'step4',
                type: 'record',
                operator: 'create',
                props: { table: 'steps', data: { name: 'step4' } },
              },
              {
                name: 'step5',
                type: 'record',
                operator: 'create',
                props: { table: 'steps', data: { name: 'step5' } },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation triggers
      await request.post('/api/automations/partial-fail/webhook', { data: {} })
      await new Promise((resolve) => setTimeout(resolve, 3000))

      // THEN: Run shows per-step statuses
      const runsRes = await request.get('/api/automations/partial-fail/runs')
      const runs = await runsRes.json()
      const steps = runs[0].steps

      expect(steps.find((s: { name: string }) => s.name === 'step1').status).toBe('completed')
      expect(steps.find((s: { name: string }) => s.name === 'step2').status).toBe('completed')
      expect(steps.find((s: { name: string }) => s.name === 'step3_fails').status).toBe('failed')
      expect(steps.find((s: { name: string }) => s.name === 'step4').status).toBe('skipped')
      expect(steps.find((s: { name: string }) => s.name === 'step5').status).toBe('skipped')

      // AND: Only steps 1-2 created records
      const stepsRes = await request.get('/api/tables/steps/records')
      const records = await stepsRes.json()
      expect(records.records).toHaveLength(2)

      // AND: Persisted run + step rows reflect the partial-failure shape
      expect(await countRunsByName(executeQuery, 'partial-fail')).toBe(1)
      const persisted = await getLatestRunByName(executeQuery, 'partial-fail')
      const persistedSteps = await findRunSteps(executeQuery, persisted.id)
      // The failing step has a non-null error and is recorded as a step row
      const failedStep = persistedSteps.find((s) => s.actionName === 'step3_fails')
      expect(failedStep).toBeTruthy()
      expect(failedStep?.error).not.toBeNull()
    }
  )

  test(
    'APP-AUTOMATION-RETRY-013: replaying a partially failed run runs the failed step again and every step after it, reusing the outputs of the steps that completed',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An order pipeline whose card charge is declined on the first run.
      // `issue_ticket` produces a value no second run could reproduce, and
      // `log_receipt` writes it, so the receipt shows whose output it read.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'replay_log',
            fields: [
              { id: 1, name: 'step', type: 'single-line-text' },
              { id: 2, name: 'ref', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'replay-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'record_order',
                type: 'record',
                operator: 'create',
                props: { table: 'replay_log', data: { step: 'order' } },
              },
              {
                name: 'issue_ticket',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: "async function execute() { return { ticket: 'T-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8) } }",
                },
              },
              {
                name: 'charge_card',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  inputData: { mode: '{{trigger.data.body.mode}}' },
                  code: "async function execute(context: CodeContext) { if (context.inputData.mode === 'decline') throw new Error('Card declined'); return { charged: true } }",
                },
              },
              {
                name: 'log_receipt',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'replay_log',
                  data: { step: 'receipt', ref: '{{issue_ticket.ticket}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // The first run is declined at `charge_card`
      await request.post('/api/automations/replay-test/webhook', { data: { mode: 'decline' } })
      await expect
        .poll(
          async () =>
            (await (await request.get('/api/automations/replay-test/runs')).json())[0]?.status,
          {
            timeout: 10_000,
          }
        )
        .toBe('failed')
      const original = (await (await request.get('/api/automations/replay-test/runs')).json())[0]
      const originalSteps = original.steps as Array<{
        name: string
        status: string
        output?: { ticket?: string }
      }>
      expect(originalSteps.find((s) => s.name === 'charge_card')?.status).toBe('failed')
      expect(originalSteps.find((s) => s.name === 'log_receipt')?.status).toBe('skipped')
      const ticket = originalSteps.find((s) => s.name === 'issue_ticket')?.output?.ticket
      expect(ticket).toMatch(/^T-/)

      // WHEN: An admin replays it with a payload the card now accepts
      const replay = await request.post(`/api/automations/replay-test/runs/${original.id}/replay`, {
        data: { triggerData: { body: { mode: 'accept' } } },
      })
      expect(replay.ok()).toBe(true)
      const replayId = (await replay.json()).id as string
      await expect
        .poll(
          async () =>
            (await (await request.get(`/api/automations/runs/${replayId}`)).json()).status,
          {
            timeout: 10_000,
          }
        )
        .toBe('completed')

      // THEN: The failed step ran again and so did the step after it, while the
      // steps that completed are recorded skipped and did not run again
      const replayed = await (await request.get(`/api/automations/runs/${replayId}`)).json()
      const statusOf = (name: string) =>
        (replayed.steps as Array<{ name: string; status: string }>).find((s) => s.name === name)
          ?.status
      expect(statusOf('record_order')).toBe('skipped')
      expect(statusOf('issue_ticket')).toBe('skipped')
      expect(statusOf('charge_card')).toBe('completed')
      expect(statusOf('log_receipt')).toBe('completed')

      // AND: The order was written once, and the receipt carries the ticket the
      // ORIGINAL run issued: the skipped step's recorded output was reused
      const records = (await (await request.get('/api/tables/replay_log/records')).json())
        .records as Array<{ fields: { step: string; ref?: string } }>
      expect(records.filter((r) => r.fields.step === 'order')).toHaveLength(1)
      const receipts = records.filter((r) => r.fields.step === 'receipt')
      expect(receipts).toHaveLength(1)
      expect(receipts[0]?.fields.ref).toBe(ticket)

      // AND: Both runs (original failed + replay) are persisted to the database
      expect(await countRunsByName(executeQuery, 'replay-test')).toBe(2)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-014: action with continueOnError allows subsequent actions to execute with completed-with-errors status',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An automation where step 2 fails but has continueOnError: true
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'continue_log',
            fields: [{ id: 1, name: 'step', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'continue-on-error',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'step1',
                type: 'record',
                operator: 'create',
                props: { table: 'continue_log', data: { step: 'before-error' } },
              },
              {
                name: 'failing_step',
                type: 'code',
                operator: 'runTypescript',
                continueOnError: true,
                props: {
                  code: 'async function execute() { throw new Error("Non-critical failure") }',
                },
              },
              {
                name: 'step3',
                type: 'record',
                operator: 'create',
                props: { table: 'continue_log', data: { step: 'after-error' } },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation triggers
      await request.post('/api/automations/continue-on-error/webhook', { data: {} })
      await new Promise((resolve) => setTimeout(resolve, 3000))

      // THEN: Both step1 and step3 executed
      const logRes = await request.get('/api/tables/continue_log/records')
      const logs = await logRes.json()
      const steps = logs.records.map((r: { fields: { step: string } }) => r.fields.step)
      expect(steps).toContain('before-error')
      expect(steps).toContain('after-error')

      // AND: Run status is "completed-with-errors"
      const runsRes = await request.get('/api/automations/continue-on-error/runs')
      const runs = await runsRes.json()
      expect(runs[0].status).toBe('completed-with-errors')

      // AND: The persisted run reflects the completed-with-errors status
      expect(await countRunsByName(executeQuery, 'continue-on-error')).toBe(1)
      const persisted = await getLatestRunByName(executeQuery, 'continue-on-error')
      expect(persisted.status).toBe('completed-with-errors')
    }
  )

  test(
    'APP-AUTOMATION-RETRY-055: replaying a failed run whose failed step fails again runs that step, leaves the steps after it skipped, and ends failed',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A three-step pipeline whose middle step always throws, after
      // writing a log line that shows it ran
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'sync_log',
            fields: [{ id: 1, name: 'step', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'nightly-sync',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'open_batch',
                type: 'record',
                operator: 'create',
                props: { table: 'sync_log', data: { step: 'opened' } },
              },
              {
                name: 'push_to_ledger',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: "async function execute(context: CodeContext) { context.log.info('step ran'); throw new Error('Ledger unreachable') }",
                },
              },
              {
                name: 'close_batch',
                type: 'record',
                operator: 'create',
                props: { table: 'sync_log', data: { step: 'closed' } },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await request.post('/api/automations/nightly-sync/webhook', { data: { batch: 'B-1042' } })
      await expect
        .poll(
          async () =>
            (await (await request.get('/api/automations/nightly-sync/runs')).json())[0]?.status,
          {
            timeout: 10_000,
          }
        )
        .toBe('failed')
      const original = (await (await request.get('/api/automations/nightly-sync/runs')).json())[0]

      // WHEN: The failed run is replayed with its own payload (an empty body)
      const replay = await request.post(`/api/automations/runs/${original.id}/replay`, { data: {} })
      expect(replay.ok()).toBe(true)
      const replayId = (await replay.json()).id as string

      // THEN: The replay ends failed, not completed, with the step's error
      await expect
        .poll(
          async () =>
            (await (await request.get(`/api/automations/runs/${replayId}`)).json()).status,
          {
            timeout: 10_000,
          }
        )
        .toBe('failed')
      const replayed = await (await request.get(`/api/automations/runs/${replayId}`)).json()
      const steps = replayed.steps as Array<{
        name: string
        status: string
        error: string | null
        logs?: Array<{ message: string }>
      }>
      expect(replayed.error).toContain('Ledger unreachable')

      // AND: The failed step ran again: it is failed, not skipped, with its log line
      const pushed = steps.find((s) => s.name === 'push_to_ledger')
      expect(pushed?.status).toBe('failed')
      expect(pushed?.error).toContain('Ledger unreachable')
      expect(pushed?.logs?.map((entry) => entry.message)).toEqual(['step ran'])

      // AND: The completed step did not run again and the step after the
      // failure did not run at all
      expect(steps.find((s) => s.name === 'open_batch')?.status).toBe('skipped')
      expect(steps.find((s) => s.name === 'close_batch')?.status).toBe('skipped')
      const records = (await (await request.get('/api/tables/sync_log/records')).json())
        .records as Array<{ fields: { step: string } }>
      expect(records.map((r) => r.fields.step)).toEqual(['opened'])
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-PARTIAL-FAILURE-REGRESSION: partial failure recovery workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'reg_log',
            fields: [{ id: 1, name: 'step', type: 'single-line-text' }],
          },
          {
            id: 2,
            name: 'replay_log',
            fields: [
              { id: 1, name: 'step', type: 'single-line-text' },
              { id: 2, name: 'ref', type: 'single-line-text' },
            ],
          },
          {
            id: 3,
            name: 'sync_log',
            fields: [{ id: 1, name: 'step', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'partial-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'ok_step',
                type: 'record',
                operator: 'create',
                props: { table: 'reg_log', data: { step: 'ok' } },
              },
              {
                name: 'bad_step',
                type: 'code',
                operator: 'runTypescript',
                continueOnError: true,
                props: {
                  code: 'async function execute() { throw new Error("Oops") }',
                },
              },
              {
                name: 'final_step',
                type: 'record',
                operator: 'create',
                props: { table: 'reg_log', data: { step: 'final' } },
              },
            ],
          },
          {
            name: 'replay-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'record_order',
                type: 'record',
                operator: 'create',
                props: { table: 'replay_log', data: { step: 'order' } },
              },
              {
                name: 'issue_ticket',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: "async function execute() { return { ticket: 'T-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8) } }",
                },
              },
              {
                name: 'charge_card',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  inputData: { mode: '{{trigger.data.body.mode}}' },
                  code: "async function execute(context: CodeContext) { if (context.inputData.mode === 'decline') throw new Error('Card declined'); return { charged: true } }",
                },
              },
              {
                name: 'log_receipt',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'replay_log',
                  data: { step: 'receipt', ref: '{{issue_ticket.ticket}}' },
                },
              },
            ],
          },
          {
            name: 'nightly-sync',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'open_batch',
                type: 'record',
                operator: 'create',
                props: { table: 'sync_log', data: { step: 'opened' } },
              },
              {
                name: 'push_to_ledger',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: "async function execute(context: CodeContext) { context.log.info('step ran'); throw new Error('Ledger unreachable') }",
                },
              },
              {
                name: 'close_batch',
                type: 'record',
                operator: 'create',
                props: { table: 'sync_log', data: { step: 'closed' } },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-RETRY-012: per-step status tracking', async () => {
        await request.post('/api/automations/partial-regression/webhook', { data: {} })
        await new Promise((resolve) => setTimeout(resolve, 3000))
      })

      await test.step('APP-AUTOMATION-RETRY-014: continueOnError completes with errors', async () => {
        const runsRes = await request.get('/api/automations/partial-regression/runs')
        const runs = await runsRes.json()
        expect(runs[0].status).toBe('completed-with-errors')
        const logRes = await request.get('/api/tables/reg_log/records')
        const logs = await logRes.json()
        expect(logs.records).toHaveLength(2)
      })

      await test.step('APP-AUTOMATION-RETRY-013: a replay runs the failed step and the tail, reusing earlier outputs', async () => {
        await request.post('/api/automations/replay-test/webhook', { data: { mode: 'decline' } })
        await expect
          .poll(
            async () =>
              (await (await request.get('/api/automations/replay-test/runs')).json())[0]?.status,
            { timeout: 10_000 }
          )
          .toBe('failed')
        const original = (await (await request.get('/api/automations/replay-test/runs')).json())[0]
        const originalSteps = original.steps as Array<{
          name: string
          status: string
          output?: { ticket?: string }
        }>
        expect(originalSteps.find((s) => s.name === 'charge_card')?.status).toBe('failed')
        expect(originalSteps.find((s) => s.name === 'log_receipt')?.status).toBe('skipped')
        const ticket = originalSteps.find((s) => s.name === 'issue_ticket')?.output?.ticket
        expect(ticket).toMatch(/^T-/)

        const replay = await request.post(
          `/api/automations/replay-test/runs/${original.id}/replay`,
          { data: { triggerData: { body: { mode: 'accept' } } } }
        )
        expect(replay.ok()).toBe(true)
        const replayId = (await replay.json()).id as string
        await expect
          .poll(
            async () =>
              (await (await request.get(`/api/automations/runs/${replayId}`)).json()).status,
            { timeout: 10_000 }
          )
          .toBe('completed')
        const replayed = await (await request.get(`/api/automations/runs/${replayId}`)).json()
        const statusOf = (name: string) =>
          (replayed.steps as Array<{ name: string; status: string }>).find((s) => s.name === name)
            ?.status
        expect(statusOf('record_order')).toBe('skipped')
        expect(statusOf('issue_ticket')).toBe('skipped')
        expect(statusOf('charge_card')).toBe('completed')
        expect(statusOf('log_receipt')).toBe('completed')

        const records = (await (await request.get('/api/tables/replay_log/records')).json())
          .records as Array<{ fields: { step: string; ref?: string } }>
        expect(records.filter((r) => r.fields.step === 'order')).toHaveLength(1)
        const receipts = records.filter((r) => r.fields.step === 'receipt')
        expect(receipts).toHaveLength(1)
        expect(receipts[0]?.fields.ref).toBe(ticket)
        expect(await countRunsByName(executeQuery, 'replay-test')).toBe(2)
      })

      await test.step('APP-AUTOMATION-RETRY-055: a failed step that fails again on replay ends the replay failed', async () => {
        await request.post('/api/automations/nightly-sync/webhook', { data: { batch: 'B-1042' } })
        await expect
          .poll(
            async () =>
              (await (await request.get('/api/automations/nightly-sync/runs')).json())[0]?.status,
            { timeout: 10_000 }
          )
          .toBe('failed')
        const original = (await (await request.get('/api/automations/nightly-sync/runs')).json())[0]

        const replay = await request.post(`/api/automations/runs/${original.id}/replay`, {
          data: {},
        })
        expect(replay.ok()).toBe(true)
        const replayId = (await replay.json()).id as string
        await expect
          .poll(
            async () =>
              (await (await request.get(`/api/automations/runs/${replayId}`)).json()).status,
            { timeout: 10_000 }
          )
          .toBe('failed')
        const replayed = await (await request.get(`/api/automations/runs/${replayId}`)).json()
        const steps = replayed.steps as Array<{
          name: string
          status: string
          error: string | null
          logs?: Array<{ message: string }>
        }>
        expect(replayed.error).toContain('Ledger unreachable')
        const pushed = steps.find((s) => s.name === 'push_to_ledger')
        expect(pushed?.status).toBe('failed')
        expect(pushed?.error).toContain('Ledger unreachable')
        expect(pushed?.logs?.map((entry) => entry.message)).toEqual(['step ran'])
        expect(steps.find((s) => s.name === 'open_batch')?.status).toBe('skipped')
        expect(steps.find((s) => s.name === 'close_batch')?.status).toBe('skipped')
        const records = (await (await request.get('/api/tables/sync_log/records')).json())
          .records as Array<{ fields: { step: string } }>
        expect(records.map((r) => r.fields.step)).toEqual(['opened'])
      })
    }
  )
})
