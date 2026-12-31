/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Webhook Send Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-WEBHOOK-SEND
 */

test.describe('US-AUTOMATIONS-ACTIONS-WEBHOOK-SEND: Send Outgoing Webhook', () => {
  test(
    'APP-AUTOMATION-ACTION-WEBHOOK-SEND-001: Webhook send action sends outgoing webhooks with HMAC',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, webhook }) => {
      // GIVEN: An automation with a webhook send action that dispatches to the
      // in-process test receiver (third-party echo services are flaky and
      // can't verify HMAC signatures — see specs/fixtures/mock-server.ts).
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'webhook-notify',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'notifyPartner',
                type: 'webhook',
                operator: 'send',
                props: {
                  url: webhook.getEndpointUrl(),
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: {
                    event: 'user-created',
                    data: '{{json trigger.data}}',
                  },
                  secret: 'test-hmac-secret',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation dispatches an outgoing webhook
      const response = await request.post('/api/automations/webhook-notify/webhook', {
        data: { userId: 'user-42', name: 'Alice' },
      })

      // THEN: Receiver got exactly 1 POST with the rendered template body AND
      // a valid HMAC-SHA256 signature computed from the test secret.
      // Why: status 200 alone proves nothing — the action could no-op silently.
      // The receiver readback proves the byte stream actually went over the wire,
      // and the HMAC verification proves the secret was applied correctly.
      expect(response.status()).toBe(200)

      const payload = await webhook.waitForWebhook(
        (p) => (p.body as { event?: string }).event === 'user-created'
      )
      expect(payload.method).toBe('POST')
      // `{{json trigger.data}}` renders the trigger data as a JSON *string*
      // (the documented helper contract — see APP-AUTOMATION-TEMPLATE-HELPER-018),
      // so `data` arrives as a serialized string the receiver must re-parse.
      const sent = JSON.parse((payload.body as { data: string }).data) as { userId: string }
      expect(sent.userId).toBe('user-42')
      expect(webhook.verifySignature(payload, 'test-hmac-secret')).toBe(true)

      const all = await webhook.getReceivedPayloads()
      expect(all).toHaveLength(1)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-WEBHOOK-SEND-REGRESSION: user can complete full webhook send workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, webhook }) => {
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'webhook-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'sendWebhook',
                type: 'webhook',
                operator: 'send',
                props: {
                  url: webhook.getEndpointUrl(),
                  method: 'POST',
                  body: { event: 'test' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-WEBHOOK-SEND-001: sends outgoing webhook', async () => {
        const response = await request.post('/api/automations/webhook-regression/webhook', {
          data: {},
        })
        expect(response.status()).toBe(200)

        const payload = await webhook.waitForWebhook(
          (p) => (p.body as { event?: string }).event === 'test'
        )
        expect(payload.method).toBe('POST')
      })
    }
  )
})
