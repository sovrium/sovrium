/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

/**
 * E2E Tests for what a webhook's request validation accepts as an email address
 *
 * Source story: docs/user-stories/as-developer/automations/triggers/webhook-request-validation.md
 *   (US-AUTOMATIONS-TRIGGERS-WEBHOOK-REQUEST-VALIDATION)
 * Decision: docs/user-stories/decisions.md DEC-1740
 * Parent story: webhook.md, which holds `requestSchema` and `querySchema` themselves
 *   (APP-AUTOMATION-TRIGGER-WEBHOOK-012 and -013)
 *
 * A newsletter runs a public sign-up webhook and a public unsubscribe webhook,
 * each checking the reader's address with `format: email`. These specs hold
 * that an address is at most 254 characters, in the body and in the query, and
 * that a very long value is answered as quickly as a short one.
 *
 * The file keeps the default spawned server: a request the server is slow to answer must not hold
 * the test runner's own event loop.
 */

test.describe('US-AUTOMATIONS-TRIGGERS-WEBHOOK-REQUEST-VALIDATION: Email values a webhook accepts', () => {
  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-REQUEST-VALIDATION-001: a public webhook refuses an email value longer than an address can be, and answers a very long one quickly, while a real address still starts the run',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a newsletter's public sign-up webhook (no auth, no path) that
      // checks the subscriber's address before it starts a run
      await startServerWithSchema({
        name: 'newsletter-signup',
        automations: [
          {
            name: 'subscribe',
            trigger: {
              type: 'webhook' as const,
              method: 'POST' as const,
              requestSchema: {
                type: 'object',
                properties: { email: { type: 'string', format: 'email' } },
                required: ['email'],
              },
            },
            actions: [
              {
                name: 'welcome',
                type: 'data' as const,
                operator: 'set' as const,
                props: { value: 'subscribed' },
              },
            ],
          },
        ],
      })
      const subscribe = (email: string) =>
        request.post('/api/automations/subscribe/webhook', { data: { email } })

      // WHEN: a reader subscribes with a real address
      const real = await subscribe('ada.lovelace@example.org')
      // THEN: the webhook accepts it (positive control: the channel works)
      expect(real.ok()).toBeTruthy()

      // WHEN: a caller sends an address-shaped value of 262 characters, past
      // the 254 an email address can hold
      const overLong = await subscribe(`${'a'.repeat(250)}@example.org`)
      // THEN: it is refused as an invalid email
      expect(overLong.status()).toBe(400)
      const overLongBody = await overLong.json()
      expect(overLongBody.error).toBe('validation_failed')
      expect(overLongBody.errors).toContain('email: must be a valid email')

      // WHEN: a caller sends a 200,000-character value, a run of dots between
      // two at signs, well inside the 1 MB body limit
      const startedAt = Date.now()
      const huge = await subscribe(`a@${'.'.repeat(200_000)}@`)
      const elapsedMs = Date.now() - startedAt

      // THEN: it is refused as an invalid email, and quickly
      expect(huge.status()).toBe(400)
      expect((await huge.json()).errors).toContain('email: must be a valid email')
      expect(elapsedMs).toBeLessThan(2000)

      // THEN: the webhook still answers a real address right after
      const after = await subscribe('grace.hopper@example.org')
      expect(after.ok()).toBeTruthy()
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-REQUEST-VALIDATION-002: a public webhook refuses a query email value longer than an address can be, while a real address in the query is accepted',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a public unsubscribe webhook (no auth, no path) that reads the
      // reader's address from the query string
      await startServerWithSchema({
        name: 'newsletter-unsubscribe',
        automations: [
          {
            name: 'unsubscribe',
            trigger: {
              type: 'webhook' as const,
              method: 'GET' as const,
              querySchema: {
                type: 'object',
                properties: { email: { type: 'string', format: 'email' } },
                required: ['email'],
              },
            },
            actions: [
              {
                name: 'farewell',
                type: 'data' as const,
                operator: 'set' as const,
                props: { value: 'unsubscribed' },
              },
            ],
          },
        ],
      })
      const unsubscribe = (email: string) =>
        request.get(`/api/automations/unsubscribe/webhook?email=${encodeURIComponent(email)}`)

      // WHEN: a reader unsubscribes with a real address
      const real = await unsubscribe('ada.lovelace@example.org')
      // THEN: the webhook accepts it (positive control: the channel works)
      expect(real.ok()).toBeTruthy()

      // WHEN: the query carries an address-shaped value of 300 characters
      const startedAt = Date.now()
      const overLong = await unsubscribe(`${'reader.'.repeat(41)}x@example.org`)
      const elapsedMs = Date.now() - startedAt

      // THEN: it is refused as an invalid email in the query, and quickly
      expect(overLong.status()).toBe(400)
      const body = await overLong.json()
      expect(body.error).toBe('validation_failed')
      expect(body.message).toBe('The query string does not match the trigger schema')
      expect(body.errors).toContain('email: must be a valid email')
      expect(elapsedMs).toBeLessThan(2000)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-REQUEST-VALIDATION-REGRESSION: a public webhook accepts addresses and only addresses, in its body and its query',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      const subscribe = (email: string) =>
        request.post('/api/automations/subscribe/webhook', { data: { email } })
      const unsubscribe = (email: string) =>
        request.get(`/api/automations/unsubscribe/webhook?email=${encodeURIComponent(email)}`)

      await test.step('Setup: boot the newsletter with its sign-up and unsubscribe webhooks', async () => {
        await startServerWithSchema({
          name: 'newsletter',
          automations: [
            {
              name: 'subscribe',
              trigger: {
                type: 'webhook' as const,
                method: 'POST' as const,
                requestSchema: {
                  type: 'object',
                  properties: { email: { type: 'string', format: 'email' } },
                  required: ['email'],
                },
              },
              actions: [
                {
                  name: 'welcome',
                  type: 'data' as const,
                  operator: 'set' as const,
                  props: { value: 'subscribed' },
                },
              ],
            },
            {
              name: 'unsubscribe',
              trigger: {
                type: 'webhook' as const,
                method: 'GET' as const,
                querySchema: {
                  type: 'object',
                  properties: { email: { type: 'string', format: 'email' } },
                  required: ['email'],
                },
              },
              actions: [
                {
                  name: 'farewell',
                  type: 'data' as const,
                  operator: 'set' as const,
                  props: { value: 'unsubscribed' },
                },
              ],
            },
          ],
        })
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-REQUEST-VALIDATION-001: body email checked at every length', async () => {
        expect((await subscribe('ada.lovelace@example.org')).ok()).toBeTruthy()
        const overLong = await subscribe(`${'a'.repeat(250)}@example.org`)
        expect(overLong.status()).toBe(400)
        expect((await overLong.json()).errors).toContain('email: must be a valid email')
        const startedAt = Date.now()
        const huge = await subscribe(`a@${'.'.repeat(200_000)}@`)
        expect(huge.status()).toBe(400)
        expect(Date.now() - startedAt).toBeLessThan(2000)
        expect((await subscribe('grace.hopper@example.org')).ok()).toBeTruthy()
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-REQUEST-VALIDATION-002: query email checked at every length', async () => {
        expect((await unsubscribe('ada.lovelace@example.org')).ok()).toBeTruthy()
        const overLong = await unsubscribe(`${'reader.'.repeat(41)}x@example.org`)
        expect(overLong.status()).toBe(400)
        const body = await overLong.json()
        expect(body.message).toBe('The query string does not match the trigger schema')
        expect(body.errors).toContain('email: must be a valid email')
      })
    }
  )
})
