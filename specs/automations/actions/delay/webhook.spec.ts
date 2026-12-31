/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { INTERNAL_SCHEDULER_HEADERS } from '@/specs/fixtures/automation-alerts'
import { respondWithStepOutput, webhookAnswerWithRunOutput } from '@/specs/fixtures/automations'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Delay Webhook Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-DELAY-WEBHOOK
 */

// ── A timeout longer than one minute (APP-AUTOMATION-ACTION-DELAY-WEBHOOK-003)
//
// Under DEC-397 a timeout above one minute parks the run as `waiting-delay` until the deadline,
// exactly like a long `delay/wait` (DEC-395), and resumes it with `timedOut: true`. The deadline
// is made to pass the way the delay/wait specs do: `resume_at` moved one hour into the past, then
// the token-gated resume sweep.

const PAYMENTS = {
  name: 'payments',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'payment_outcomes',
      fields: [
        { name: 'order_ref', type: 'single-line-text' as const },
        { name: 'timed_out', type: 'single-line-text' as const },
      ],
      permissions: { read: 'authenticated' as const },
    },
  ],
  automations: [
    {
      name: 'await-payment',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'waitForPayment',
          type: 'delay' as const,
          operator: 'webhook' as const,
          props: { timeout: '2h', onTimeout: 'continue' as const },
        },
        {
          name: 'recordOutcome',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'payment_outcomes',
            data: {
              order_ref: '{{trigger.data.orderRef}}',
              timed_out: '{{steps.waitForPayment.timedOut}}',
            },
          },
        },
      ],
    },
  ],
} as const

/** The outcomes the resumed tail recorded. */
async function paymentOutcomes(
  executeQuery: ExecuteQueryFn
): Promise<readonly { order_ref: string; timed_out: string }[]> {
  const { rows } = await executeQuery('SELECT order_ref, timed_out FROM payment_outcomes')
  return rows as { order_ref: string; timed_out: string }[]
}

/** Park an order on its payment wait; answers the run id and when it was triggered. */
async function parkOrder(
  request: APIRequestContext,
  orderRef: string
): Promise<{ readonly runId: string; readonly triggeredAt: number }> {
  const triggeredAt = Date.now()
  const response = await request.post('/api/automations/await-payment/webhook', {
    data: { orderRef },
  })
  expect(response.status()).toBe(200)
  const body = (await response.json()) as { id: string; status: string }
  expect(body.status).toBe('waiting-delay')
  return { runId: body.id, triggeredAt }
}

/** Make the deadline pass and run the resume sweep on demand. */
async function passDeadline(
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  runId: string
): Promise<void> {
  await executeQuery('UPDATE system.automation_runs SET resume_at = $1 WHERE id = $2', [
    new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    runId,
  ])
  const sweep = await request.post('/api/internal/automations/resume-delayed-runs', {
    headers: INTERNAL_SCHEDULER_HEADERS,
  })
  expect(sweep.status()).toBe(200)
}

test.describe('US-AUTOMATIONS-ACTIONS-DELAY-WEBHOOK: Delay Webhook Action', () => {
  test(
    'APP-AUTOMATION-ACTION-DELAY-WEBHOOK-001: delay:webhook action pauses execution until an external webhook callback is received',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with a delay:webhook action that waits for an external callback
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'wait-for-callback',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'waitForApproval',
                type: 'delay',
                operator: 'webhook',
                props: {},
              },
              {
                name: 'afterCallback',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { approved: true, callbackData: context.inputData.callbackId } }',
                  inputData: { callbackId: '{{steps.waitForApproval.callbackId}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered and then the callback URL is called
      const triggerResponse = await request.post('/api/automations/wait-for-callback/webhook', {
        data: { orderId: 'order-123' },
      })

      // THEN: The automation provides a callback URL and pauses until it is called
      expect([200, 202]).toContain(triggerResponse.status())
      const triggerBody = await webhookAnswerWithRunOutput(request, triggerResponse)
      expect(triggerBody.output?.callbackUrl).toBeDefined()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DELAY-WEBHOOK-002: delay:webhook action times out if the callback is not received within the specified timeout',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with a delay:webhook action that has a short timeout
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'webhook-timeout',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'waitWithTimeout',
                type: 'delay',
                operator: 'webhook',
                props: {
                  timeout: '2s',
                },
              },
              {
                name: 'afterTimeout',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { timedOut: context.inputData.timedOut === true || context.inputData.timedOut === "true" } }',
                  inputData: { timedOut: '{{steps.waitWithTimeout.timedOut}}' },
                },
              },
              respondWithStepOutput('{{steps.afterTimeout}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered but no callback is sent within the timeout period
      const response = await request.post('/api/automations/webhook-timeout/webhook', {
        data: {},
      })

      // THEN: The action times out and the run continues with a timeout indicator
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.timedOut).toBe(true)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-DELAY-WEBHOOK-REGRESSION: user can complete full delay:webhook action workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'delay-webhook-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'waitForCallback',
                type: 'delay',
                operator: 'webhook',
                props: { timeout: '5s' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-DELAY-WEBHOOK-001: pauses until callback received', async () => {
        const response = await request.post('/api/automations/delay-webhook-test/webhook', {
          data: {},
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-DELAY-WEBHOOK-002: times out without callback', async () => {
        const response = await request.post('/api/automations/delay-webhook-test/webhook', {
          data: {},
        })
        expect(response.status()).toBe(200)
      })

      await startServerWithSchema(PAYMENTS)
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-DELAY-WEBHOOK-REGRESSION-2 + APP-AUTOMATION-ACTION-DELAY-WEBHOOK-003: a long timeout parks the run and resumes it timed out', async () => {
        const { runId } = await parkOrder(request, 'ORD-3307')
        expect(await paymentOutcomes(executeQuery)).toEqual([])
        await passDeadline(request, executeQuery, runId)
        await expect
          .poll(() => paymentOutcomes(executeQuery))
          .toEqual([{ order_ref: 'ORD-3307', timed_out: 'true' }])
      })
    }
  )
})

test.describe('US-AUTOMATIONS-ACTIONS-DELAY-WEBHOOK: Delay Webhook Action — timeouts longer than one minute', () => {
  test(
    'APP-AUTOMATION-ACTION-DELAY-WEBHOOK-003: a timeout longer than one minute parks the run until its deadline, then resumes it with timedOut true',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an order flow that waits up to two hours for the payment provider
      await startServerWithSchema(PAYMENTS)
      await createAuthenticatedAdmin()

      // WHEN: an order is placed
      const { runId, triggeredAt } = await parkOrder(request, 'ORD-2041')

      // THEN: the run waits until the two-hour deadline, not one clamped minute
      const detail = (await (await request.get(`/api/automations/runs/${runId}`)).json()) as {
        status: string
        resumeAt: string
      }
      expect(detail.status).toBe('waiting-delay')
      expect(Date.parse(detail.resumeAt)).toBeGreaterThanOrEqual(
        triggeredAt + 2 * 60 * 60 * 1000 - 5000
      )
      expect(await paymentOutcomes(executeQuery)).toEqual([])

      // WHEN: the deadline passes with no callback
      await passDeadline(request, executeQuery, runId)

      // THEN: the run resumed past the wait, which reports that it timed out
      await expect
        .poll(() => paymentOutcomes(executeQuery))
        .toEqual([{ order_ref: 'ORD-2041', timed_out: 'true' }])
    }
  )
})
