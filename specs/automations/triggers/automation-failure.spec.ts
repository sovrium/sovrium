/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { countRunsByName, expect, getLatestRunByName, test } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Automation Failure Trigger
 *
 * User Story: US-AUTOMATIONS-TRIGGERS-AUTOMATION-FAILURE
 *
 * The automation-failure trigger fires when an automation fails after exhausting all retries.
 * It supports global (any failure) or filtered (specific automations) modes.
 * Automations with this trigger are excluded from triggering other failure triggers.
 */

test.describe('US-AUTOMATIONS-TRIGGERS-AUTOMATION-FAILURE: Automation Failure Trigger', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-AUTOMATION-TRIGGER-FAILURE-001: automation-failure trigger without automations filter fires on any automation failure',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: A global failure handler (no automations filter) and a deliberately failing automation
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'error_log',
            fields: [
              { id: 1, name: 'failed_automation', type: 'single-line-text' },
              { id: 2, name: 'error_message', type: 'long-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'will-fail',
            trigger: { type: 'webhook', method: 'POST' },
            retry: { maxAttempts: 1 },
            actions: [
              {
                name: 'failingStep',
                type: 'http',
                operator: 'request',
                props: {
                  url: 'http://localhost:99999/nonexistent',
                  method: 'GET',
                },
              },
            ],
          },
          {
            name: 'global-failure-handler',
            trigger: { type: 'automation-failure' },
            actions: [
              {
                name: 'logError',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'error_log',
                  data: {
                    failed_automation: '{{trigger.data.automationName}}',
                    error_message: '{{trigger.data.error}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The failing automation is triggered
      await request.post('/api/automations/will-fail/webhook', { data: {} })

      // THEN: The global failure handler fires and logs the error
      const logRes = await request.get('/api/tables/error_log/records')
      const logs = await logRes.json()
      expect(logs.records.length).toBeGreaterThanOrEqual(1)
      expect(logs.records[0].fields['failed_automation']).toBe('will-fail')
      expect(logs.records[0].fields['error_message']).toBeTruthy()

      // AND: The failed run is persisted with status and error
      const failed = await getLatestRunByName(executeQuery, 'will-fail')
      expect(failed.error).not.toBeNull()
      // The handler run must also be persisted (proves it actually ran)
      expect(await countRunsByName(executeQuery, 'global-failure-handler')).toBeGreaterThanOrEqual(
        1
      )
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-FAILURE-002: automation-failure trigger with automations filter fires only for listed automations',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: A filtered failure handler that only watches 'payment-flow'
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'alerts',
            fields: [{ id: 1, name: 'source', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'payment-flow',
            trigger: { type: 'webhook', method: 'POST' },
            retry: { maxAttempts: 1 },
            actions: [
              {
                name: 'failHttp',
                type: 'http',
                operator: 'request',
                props: { url: 'http://localhost:99999/fail', method: 'POST' },
              },
            ],
          },
          {
            name: 'email-flow',
            trigger: { type: 'webhook', method: 'POST' },
            retry: { maxAttempts: 1 },
            actions: [
              {
                name: 'failHttp',
                type: 'http',
                operator: 'request',
                props: { url: 'http://localhost:99999/fail', method: 'POST' },
              },
            ],
          },
          {
            name: 'payment-failure-alert',
            trigger: {
              type: 'automation-failure',
              automations: ['payment-flow'],
            },
            actions: [
              {
                name: 'logAlert',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'alerts',
                  data: { source: '{{trigger.data.automationName}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Both automations fail
      await request.post('/api/automations/email-flow/webhook', { data: {} })
      await request.post('/api/automations/payment-flow/webhook', { data: {} })

      // THEN: Only the payment-flow failure creates an alert (email-flow is not watched)
      const alertRes = await request.get('/api/tables/alerts/records')
      const alerts = await alertRes.json()
      const sources = alerts.records.map((r: { fields: { source: string } }) => r.fields.source)
      expect(sources).toContain('payment-flow')
      expect(sources).not.toContain('email-flow')

      // AND: Both failed runs are persisted; only payment-failure-alert handler runs
      expect(await countRunsByName(executeQuery, 'payment-flow')).toBe(1)
      expect(await countRunsByName(executeQuery, 'email-flow')).toBe(1)
      // Filter is honored at the persistence layer too: handler ran exactly once for payment-flow
      expect(await countRunsByName(executeQuery, 'payment-failure-alert')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-FAILURE-003: automation-failure trigger provides error details in trigger context',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: A failure handler that captures all available error context fields,
      // behind a step that fails TRANSIENTLY (a 500 answer) so the retry policy
      // runs both attempts. A malformed url (`localhost:99999`) is a refusal of
      // the outbound guard, which DEC-448 makes non-retryable.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'failure_detail',
            fields: [
              { id: 1, name: 'automation_name', type: 'single-line-text' },
              { id: 2, name: 'run_id', type: 'single-line-text' },
              { id: 3, name: 'error', type: 'long-text' },
              { id: 4, name: 'attempt', type: 'single-line-text' },
              { id: 5, name: 'max_attempts', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'broken-sync',
            trigger: { type: 'webhook', method: 'POST' },
            retry: { maxAttempts: 2 },
            actions: [
              {
                name: 'badRequest',
                type: 'http',
                operator: 'request',
                props: { url: mockServer.getApiStatusUrl(500, 'broken'), method: 'GET' },
              },
            ],
          },
          {
            name: 'detail-logger',
            trigger: { type: 'automation-failure' },
            actions: [
              {
                name: 'captureDetails',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'failure_detail',
                  data: {
                    automation_name: '{{trigger.data.automationName}}',
                    run_id: '{{trigger.data.runId}}',
                    error: '{{trigger.data.error}}',
                    attempt: '{{trigger.data.attempt}}',
                    max_attempts: '{{trigger.data.maxAttempts}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The broken automation fails after exhausting retries
      await request.post('/api/automations/broken-sync/webhook', { data: {} })

      // THEN: The failure handler captures detailed error context
      const detailRes = await request.get('/api/tables/failure_detail/records')
      const details = await detailRes.json()
      expect(details.records.length).toBeGreaterThanOrEqual(1)
      const record = details.records[0]
      expect(record.fields['automation_name']).toBe('broken-sync')
      expect(record.fields['run_id']).toBeTruthy()
      expect(record.fields.error).toBeTruthy()
      expect(record.fields.attempt).toBe('2')
      expect(record.fields['max_attempts']).toBe('2')

      // AND: The failed run is persisted with a non-null error
      const failed = await getLatestRunByName(executeQuery, 'broken-sync')
      expect(failed.error).not.toBeNull()
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-FAILURE-004: automations with automation-failure trigger do NOT trigger other automation-failure triggers (cascade prevention)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: Two failure handlers — one that also fails, and a meta-handler watching all
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'cascade_log',
            fields: [{ id: 1, name: 'handler', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'original-workflow',
            trigger: { type: 'webhook', method: 'POST' },
            retry: { maxAttempts: 1 },
            actions: [
              {
                name: 'fail',
                type: 'http',
                operator: 'request',
                props: { url: 'http://localhost:99999/fail', method: 'GET' },
              },
            ],
          },
          {
            name: 'failing-error-handler',
            trigger: { type: 'automation-failure' },
            retry: { maxAttempts: 1 },
            actions: [
              {
                name: 'alsoFails',
                type: 'http',
                operator: 'request',
                props: { url: 'http://localhost:99999/also-fail', method: 'POST' },
              },
            ],
          },
          {
            name: 'meta-error-handler',
            trigger: { type: 'automation-failure' },
            actions: [
              {
                name: 'logCascade',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'cascade_log',
                  data: { handler: '{{trigger.data.automationName}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The original workflow fails (triggers both failure handlers)
      await request.post('/api/automations/original-workflow/webhook', { data: {} })

      // THEN: meta-error-handler logs the original failure, but NOT the failing-error-handler's failure
      // (cascade prevention: automation-failure triggers don't trigger other automation-failure triggers)
      const logRes = await request.get('/api/tables/cascade_log/records')
      const logs = await logRes.json()
      const handlers = logs.records.map((r: { fields: { handler: string } }) => r.fields.handler)
      expect(handlers).toContain('original-workflow')
      expect(handlers).not.toContain('failing-error-handler')

      // AND: The original failed run + meta-error-handler runs are persisted.
      // failing-error-handler also ran but its failure must NOT have cascaded.
      const original = await getLatestRunByName(executeQuery, 'original-workflow')
      expect(original.error).not.toBeNull()
      expect(await countRunsByName(executeQuery, 'meta-error-handler')).toBeGreaterThanOrEqual(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-FAILURE-005: automation-failure trigger fires when a watched automation ends by a flow/stop with status error, at the top level and inside a path',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: two intake webhooks that refuse bad input with a flow/stop
      // status error — one at the top level, one from inside a path — and a
      // failure handler watching both
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'incidents',
            fields: [
              { id: 1, name: 'automation', type: 'single-line-text' },
              { id: 2, name: 'reason', type: 'long-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'supplier-feed',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'refuseFeed',
                type: 'flow',
                operator: 'stop',
                props: { status: 'error', message: 'Supplier feed is missing its price list' },
              },
            ],
          },
          {
            name: 'booking-intake',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'routeBooking',
                type: 'path',
                operator: 'branch',
                props: {
                  mode: 'first-match',
                  paths: [
                    {
                      name: 'fullyBooked',
                      condition: {
                        conditions: [
                          { field: '{{trigger.data.seats}}', operator: 'greaterThan', value: 12 },
                        ],
                      },
                      actions: [
                        {
                          name: 'refuseBooking',
                          type: 'flow',
                          operator: 'stop',
                          props: { status: 'error', message: 'Workshop has only 12 seats left' },
                        },
                      ],
                    },
                    {
                      name: 'available',
                      actions: [
                        {
                          name: 'acceptBooking',
                          type: 'flow',
                          operator: 'stop',
                          props: { status: 'success', message: 'Booking accepted' },
                        },
                      ],
                    },
                  ],
                },
              },
            ],
          },
          {
            name: 'intake-incidents',
            trigger: {
              type: 'automation-failure',
              automations: ['supplier-feed', 'booking-intake'],
            },
            actions: [
              {
                name: 'logIncident',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'incidents',
                  data: {
                    automation: '{{trigger.data.automationName}}',
                    reason: '{{trigger.data.error}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN (control): a booking within capacity is accepted by a success stop
      await request.post('/api/automations/booking-intake/webhook', { data: { seats: 4 } })

      // WHEN: the supplier feed and an oversized booking are both refused
      await request.post('/api/automations/supplier-feed/webhook', { data: {} })
      await request.post('/api/automations/booking-intake/webhook', { data: { seats: 30 } })

      // THEN: the handler logged one incident per refusal, carrying the stop's
      // message — and none for the accepted booking
      await expect
        .poll(
          async () =>
            (await executeQuery('SELECT automation, reason FROM incidents ORDER BY automation'))
              .rows,
          { timeout: 10_000 }
        )
        .toEqual([
          { automation: 'booking-intake', reason: 'Workshop has only 12 seats left' },
          { automation: 'supplier-feed', reason: 'Supplier feed is missing its price list' },
        ])
      expect(await countRunsByName(executeQuery, 'intake-incidents')).toBe(2)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-TRIGGER-FAILURE-006: a switched-off automation-failure workflow does not run when an automation fails, while a switched-on one beside it does',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a nightly stock sync that fails, an error workflow left switched off
      // (as an imported error workflow arrives), and an enabled one beside it
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'alerts',
            fields: [
              { id: 1, name: 'channel', type: 'single-line-text' },
              { id: 2, name: 'failed_automation', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'stock-sync',
            trigger: { type: 'webhook', method: 'POST' },
            retry: { maxAttempts: 1 },
            actions: [
              {
                name: 'pullSupplierStock',
                type: 'http',
                operator: 'request',
                props: { url: 'http://localhost:99999/stock', method: 'GET' },
              },
            ],
          },
          {
            name: 'failure-to-chat',
            enabled: false,
            trigger: { type: 'automation-failure' },
            actions: [
              {
                name: 'postToChat',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'alerts',
                  data: { channel: 'chat', failed_automation: '{{trigger.data.automationName}}' },
                },
              },
            ],
          },
          {
            name: 'failure-to-log',
            trigger: { type: 'automation-failure' },
            actions: [
              {
                name: 'writeLog',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'alerts',
                  data: { channel: 'log', failed_automation: '{{trigger.data.automationName}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: the stock sync is started and fails
      await request.post('/api/automations/stock-sync/webhook', { data: {} })

      // THEN (control): the enabled error workflow ran and wrote its alert
      await expect
        .poll(async () => countRunsByName(executeQuery, 'failure-to-log'), { timeout: 10_000 })
        .toBeGreaterThanOrEqual(1)
      const alerts = await (await request.get('/api/tables/alerts/records')).json()
      const channels = (
        alerts.records as ReadonlyArray<{ readonly fields: Record<string, unknown> }>
      ).map((record) => record.fields['channel'])
      expect(channels).toContain('log')

      // AND: the switched-off one ran nothing: no alert in its channel, and no run
      expect(channels).not.toContain('chat')
      expect(await countRunsByName(executeQuery, 'failure-to-chat')).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-FAILURE-REGRESSION: user can complete full automation-failure trigger workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: Configuration with failure handlers and a deliberately failing automation
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'error_log',
            fields: [
              { id: 1, name: 'automation_name', type: 'single-line-text' },
              { id: 2, name: 'error', type: 'long-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'flaky-api',
            trigger: { type: 'webhook', method: 'POST' },
            retry: { maxAttempts: 1 },
            actions: [
              {
                name: 'callBroken',
                type: 'http',
                operator: 'request',
                props: { url: 'http://localhost:99999/fail', method: 'GET' },
              },
            ],
          },
          {
            name: 'refuse-feed',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'refuseFeed',
                type: 'flow',
                operator: 'stop',
                props: { status: 'error', message: 'Supplier feed is missing its price list' },
              },
            ],
          },
          {
            name: 'global-error-logger',
            trigger: { type: 'automation-failure' },
            actions: [
              {
                name: 'logError',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'error_log',
                  data: {
                    automation_name: '{{trigger.data.automationName}}',
                    error: '{{trigger.data.error}}',
                  },
                },
              },
            ],
          },
          {
            name: 'switched-off-logger',
            enabled: false,
            trigger: { type: 'automation-failure' },
            actions: [
              {
                name: 'logSwitchedOff',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'error_log',
                  data: { automation_name: 'switched-off', error: '{{trigger.data.error}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-TRIGGER-FAILURE-001: global failure handler fires on any failure', async () => {
        await request.post('/api/automations/flaky-api/webhook', { data: {} })
        const logRes = await request.get('/api/tables/error_log/records')
        const logs = await logRes.json()
        expect(logs.records.length).toBeGreaterThanOrEqual(1)
        expect(logs.records[0].fields['automation_name']).toBe('flaky-api')
      })

      await test.step('APP-AUTOMATION-TRIGGER-FAILURE-002: filtered handler fires only for listed automations', async () => {
        // Covered in @spec test with separate configuration
      })

      await test.step('APP-AUTOMATION-TRIGGER-FAILURE-003: error details provided in trigger context', async () => {
        const logRes = await request.get('/api/tables/error_log/records')
        const logs = await logRes.json()
        expect(logs.records[0].fields.error).toBeTruthy()
      })

      await test.step('APP-AUTOMATION-TRIGGER-FAILURE-004: cascade prevention — failure handlers do not trigger other failure handlers', async () => {
        // Covered in @spec test with deliberate cascading failure setup
      })

      await test.step('APP-AUTOMATION-TRIGGER-FAILURE-005: an error flow/stop fires the failure handler', async () => {
        await request.post('/api/automations/refuse-feed/webhook', { data: {} })
        await expect
          .poll(
            async () =>
              (
                (await (await request.get('/api/tables/error_log/records')).json()) as {
                  readonly records: readonly { readonly fields: Record<string, string> }[]
                }
              ).records.map((r) => r.fields['automation_name']),
            { timeout: 10_000 }
          )
          .toContain('refuse-feed')
      })

      await test.step('APP-AUTOMATION-TRIGGER-FAILURE-006: a switched-off failure handler does not run', async () => {
        const logs = (await (await request.get('/api/tables/error_log/records')).json()) as {
          readonly records: readonly { readonly fields: Record<string, string> }[]
        }
        expect(logs.records.map((r) => r.fields['automation_name'])).not.toContain('switched-off')
        expect(await countRunsByName(executeQuery, 'switched-off-logger')).toBe(0)
      })
    }
  )
})
