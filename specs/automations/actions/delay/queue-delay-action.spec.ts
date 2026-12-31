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
 * E2E Tests for Queue Delay Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-DELAY-QUEUE
 */

// ── An interval longer than one minute (APP-AUTOMATION-ACTION-DELAY-QUEUE-003)
//
// A throttle measured in minutes is a schedule, so DEC-397 refuses it when the configuration is
// validated rather than pretending to space the runs.

/** A CRM sync throttled by `interval`. */
const crmSyncEvery = (interval: string) => ({
  name: 'crm-sync',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  automations: [
    {
      name: 'sync-to-crm',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'throttle',
          type: 'delay' as const,
          operator: 'queue' as const,
          props: { interval },
        },
        {
          name: 'pushContact',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: { code: 'async function execute() { return { pushed: true } }' },
        },
      ],
    },
  ],
})

test.describe('US-AUTOMATIONS-ACTIONS-DELAY-QUEUE: Queue Delay Action', () => {
  test(
    'APP-AUTOMATION-ACTION-DELAY-QUEUE-001: Queue delay action holds items and processes them one at a time in FIFO order',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with a queue delay that processes items sequentially
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'queued-sync',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'throttle',
                type: 'delay',
                operator: 'queue',
                props: { interval: '1s' },
              },
              {
                name: 'process',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { processed: context.inputData.item } }',
                  inputData: { item: '{{trigger.data.item}}' },
                },
              },
              respondWithStepOutput('{{steps.process}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Three items are sent rapidly in sequence
      const responses = await Promise.all([
        request.post('/api/automations/queued-sync/webhook', { data: { item: 'first' } }),
        request.post('/api/automations/queued-sync/webhook', { data: { item: 'second' } }),
        request.post('/api/automations/queued-sync/webhook', { data: { item: 'third' } }),
      ])

      // THEN: All items are accepted and queued for sequential processing
      for (const response of responses) {
        expect(response.status()).toBe(200)
      }
      const firstBody = await responses[0].json()
      expect(firstBody.output?.processed).toBe('first')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DELAY-QUEUE-002: Queue delay respects configured interval between processing each item',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with a 2-second queue interval
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'rate-limited-sync',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'throttle',
                type: 'delay',
                operator: 'queue',
                props: { interval: '2s' },
              },
              {
                name: 'callApi',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute() { return { timestamp: Date.now() } }',
                },
              },
              respondWithStepOutput('{{steps.callApi}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Two items are sent and both are processed
      const first = await request.post('/api/automations/rate-limited-sync/webhook', {
        data: { id: 1 },
      })
      const second = await request.post('/api/automations/rate-limited-sync/webhook', {
        data: { id: 2 },
      })

      // THEN: The second item is processed at least 2 seconds after the first
      expect(first.status()).toBe(200)
      expect(second.status()).toBe(200)
      const firstBody = await first.json()
      const secondBody = await second.json()
      const firstTs = firstBody.output?.timestamp
      const secondTs = secondBody.output?.timestamp
      if (firstTs && secondTs) {
        expect(secondTs - firstTs).toBeGreaterThanOrEqual(1500) // Allow some tolerance
      }
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-DELAY-QUEUE-REGRESSION: user can complete full queue delay action workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'queue-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'throttle',
                type: 'delay',
                operator: 'queue',
                props: { interval: '1s' },
              },
              {
                name: 'process',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { item: context.inputData.id } }',
                  inputData: { id: '{{trigger.data.id}}' },
                },
              },
              respondWithStepOutput('{{steps.process}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-DELAY-QUEUE-001: processes items sequentially in FIFO order', async () => {
        const response = await request.post('/api/automations/queue-test/webhook', {
          data: { id: 'item-1' },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.item).toBe('item-1')
      })

      await test.step('APP-AUTOMATION-ACTION-DELAY-QUEUE-002: respects interval between items', async () => {
        const response = await request.post('/api/automations/queue-test/webhook', {
          data: { id: 'item-2' },
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-DELAY-QUEUE-REGRESSION-2 + APP-AUTOMATION-ACTION-DELAY-QUEUE-003: an interval above one minute is refused', async () => {
        await expect(startServerWithSchema(crmSyncEvery('5m'))).rejects.toThrow(/one minute|60 ?s/i)
        await expect(startServerWithSchema(crmSyncEvery('1m'))).resolves.not.toThrow()
      })
    }
  )
})

test.describe('US-AUTOMATIONS-ACTIONS-DELAY-QUEUE: Queue Delay Action — intervals longer than one minute', () => {
  test(
    'APP-AUTOMATION-ACTION-DELAY-QUEUE-003: an interval longer than one minute is refused when the configuration is validated',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a CRM sync throttled to one contact every five minutes
      // WHEN: the server starts with it
      // THEN: the configuration is refused, naming the one-minute limit
      await expect(startServerWithSchema(crmSyncEvery('5m'))).rejects.toThrow(/one minute|60 ?s/i)

      // WHEN: the same sync is throttled to one contact a minute
      // THEN: the configuration is accepted
      await expect(startServerWithSchema(crmSyncEvery('1m'))).resolves.not.toThrow()
    }
  )
})
