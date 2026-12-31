/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHmac } from 'node:crypto'
import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Webhook Testing
 *
 * Credential headers are asserted on the request the receiver got; the
 * delivery log keeps their names, never their values (APP-TABLES-WEBHOOKS-069).
 */

test.describe('US-TABLES-TABLE-WEBHOOKS-006: Webhook Testing', () => {
  test(
    'API-TABLES-WEBHOOKS-011: POST /test sends a test payload to the configured URL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, webhook }) => {
      // GIVEN: A table with a webhook configured
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [
              { id: 1, name: 'customer', type: 'single-line-text', required: true },
              { id: 2, name: 'total', type: 'decimal', required: true },
            ],
            webhooks: [
              {
                name: 'notify-fulfillment',
                url: webhook.getEndpointUrl(),
                events: ['create', 'update'],
              },
            ],
          },
        ],
      })

      await createAuthenticatedAdmin({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: Sending a test payload
      const response = await request.post('/api/tables/orders/webhooks/notify-fulfillment/test')

      // THEN: The RECEIVER actually got a request.
      //
      // The receiver is read first, so the response-shape assertions describe a delivery that
      // demonstrably happened.
      const delivered = await webhook.waitForWebhook()
      expect(delivered).toBeTruthy()

      expect(response.status()).toBe(200)
      const body = await response.json()
      // `success` must be TRUE, not merely present.
      expect(body.success).toBe(true)
      // The receiver answers 200, so the reported upstream status must say so.
      expect(body.httpStatus).toBe(200)
      expect(typeof body.duration).toBe('number')
    }
  )

  test(
    'API-TABLES-WEBHOOKS-012: test payload includes "test": true flag for receiver identification',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery, webhook }) => {
      // GIVEN: A table with a webhook
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
            webhooks: [
              {
                name: 'test-flag-hook',
                url: webhook.getEndpointUrl(),
                events: ['create'],
              },
            ],
          },
        ],
      })

      await createAuthenticatedAdmin({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: Sending a test payload
      await request.post('/api/tables/orders/webhooks/test-flag-hook/test')

      // THEN: The delivered payload contains test: true
      const delivery = await executeQuery(
        "SELECT payload FROM _webhook_deliveries WHERE webhook_name = 'test-flag-hook' ORDER BY id DESC LIMIT 1"
      )
      const payload = JSON.parse(delivery.payload)
      expect(payload.test).toBe(true)
    }
  )

  test(
    'API-TABLES-WEBHOOKS-013: test payload uses webhook.test event type',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery, webhook }) => {
      // GIVEN: A table with a webhook
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
            webhooks: [
              {
                name: 'event-type-hook',
                url: webhook.getEndpointUrl(),
                events: ['create'],
              },
            ],
          },
        ],
      })

      await createAuthenticatedAdmin({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: Sending a test payload
      await request.post('/api/tables/orders/webhooks/event-type-hook/test')

      // THEN: The event type is 'webhook.test'
      const delivery = await executeQuery(
        "SELECT payload FROM _webhook_deliveries WHERE webhook_name = 'event-type-hook' ORDER BY id DESC LIMIT 1"
      )
      const payload = JSON.parse(delivery.payload)
      expect(payload.event).toBe('webhook.test')
    }
  )

  test(
    'API-TABLES-WEBHOOKS-014: test payload includes sample data matching table field structure',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery, webhook }) => {
      // GIVEN: A table with specific field types
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [
              { id: 1, name: 'customer', type: 'single-line-text', required: true },
              { id: 2, name: 'total', type: 'decimal', required: true },
              {
                id: 3,
                name: 'status',
                type: 'single-select',
                options: ['pending', 'shipped'],
              },
            ],
            webhooks: [
              {
                name: 'sample-data-hook',
                url: webhook.getEndpointUrl(),
                events: ['create'],
              },
            ],
          },
        ],
      })

      await createAuthenticatedAdmin({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: Sending a test payload
      await request.post('/api/tables/orders/webhooks/sample-data-hook/test')

      // THEN: The test payload includes synthetic sample data for each field
      const delivery = await executeQuery(
        "SELECT payload FROM _webhook_deliveries WHERE webhook_name = 'sample-data-hook' ORDER BY id DESC LIMIT 1"
      )
      const payload = JSON.parse(delivery.payload)
      expect(payload.data.record).toBeDefined()
      expect(payload.data.record.id).toBeDefined()
      // Fields should be present with sample values
      expect(payload.data.record).toHaveProperty('customer')
      expect(payload.data.record).toHaveProperty('total')
      expect(payload.data.record).toHaveProperty('status')
    }
  )

  test(
    'API-TABLES-WEBHOOKS-015: test response includes success status, HTTP status, and duration',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, webhook }) => {
      // GIVEN: A table with a webhook
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
            webhooks: [
              {
                name: 'response-details-hook',
                url: webhook.getEndpointUrl(),
                events: ['create'],
              },
            ],
          },
        ],
      })

      await createAuthenticatedAdmin({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: Sending a test payload
      const response = await request.post('/api/tables/orders/webhooks/response-details-hook/test')

      // THEN: The response contains success, httpStatus, and duration
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(typeof body.success).toBe('boolean')
      expect(typeof body.httpStatus).toBe('number')
      expect(typeof body.duration).toBe('number')
    }
  )

  test(
    'API-TABLES-WEBHOOKS-016: test respects webhook authentication config',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery, webhook }) => {
      // GIVEN: A table with an HMAC-authenticated webhook
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
            webhooks: [
              {
                name: 'auth-test-hook',
                url: webhook.getEndpointUrl(),
                events: ['create'],
                auth: {
                  type: 'hmac',
                  secret: 'test-secret',
                  algorithm: 'sha256',
                  header: 'X-Signature',
                },
              },
            ],
          },
        ],
      })

      await createAuthenticatedAdmin({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: Sending a test payload
      await request.post('/api/tables/orders/webhooks/auth-test-hook/test')

      // THEN: The receiver gets the test delivery signed over the body it received
      const received = await webhook.waitForWebhook()
      const expected = createHmac('sha256', 'test-secret').update(received.rawBody).digest('hex')
      expect(received.headers['x-signature']).toBe(`sha256=${expected}`)

      // AND: The delivery log records that the signature header was sent
      const delivery = await executeQuery(
        "SELECT request_headers FROM _webhook_deliveries WHERE webhook_name = 'auth-test-hook' ORDER BY id DESC LIMIT 1"
      )
      expect(JSON.parse(delivery.request_headers)).toHaveProperty('X-Signature')
    }
  )

  test(
    'API-TABLES-WEBHOOKS-017: test creates a delivery log entry tagged as test',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery, webhook }) => {
      // GIVEN: A table with a webhook
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
            webhooks: [
              {
                name: 'log-test-hook',
                url: webhook.getEndpointUrl(),
                events: ['create'],
              },
            ],
          },
        ],
      })

      await createAuthenticatedAdmin({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: Sending a test payload
      await request.post('/api/tables/orders/webhooks/log-test-hook/test')

      // THEN: A delivery log entry exists and is tagged as a test delivery
      const delivery = await executeQuery(
        "SELECT is_test, event FROM _webhook_deliveries WHERE webhook_name = 'log-test-hook' ORDER BY id DESC LIMIT 1"
      )
      expect(delivery.is_test).toBe(true)
      expect(delivery.event).toBe('webhook.test')
    }
  )

  test(
    'API-TABLES-WEBHOOKS-018: returns 404 for non-existent table or webhook',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, webhook }) => {
      // GIVEN: A table with a webhook
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
            webhooks: [
              {
                name: 'real-hook',
                url: webhook.getEndpointUrl(),
                events: ['create'],
              },
            ],
          },
        ],
      })

      await createAuthenticatedAdmin({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: Sending test to non-existent webhook
      const badWebhook = await request.post('/api/tables/orders/webhooks/nonexistent/test')
      // THEN: 404 is returned
      expect(badWebhook.status()).toBe(404)

      // WHEN: Sending test to non-existent table
      const badTable = await request.post('/api/tables/nonexistent/webhooks/real-hook/test')
      // THEN: 404 is returned
      expect(badTable.status()).toBe(404)
    }
  )

  test(
    'API-TABLES-WEBHOOKS-019: returns 502 with error details when endpoint is unreachable',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: A table with a webhook pointing to an unreachable endpoint
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
            webhooks: [
              {
                name: 'unreachable-hook',
                url: 'https://10.255.255.1/hooks',
                events: ['create'],
              },
            ],
          },
        ],
      })

      await createAuthenticatedAdmin({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: Sending a test payload to unreachable endpoint
      const response = await request.post('/api/tables/orders/webhooks/unreachable-hook/test')

      // THEN: Returns 502 with error details
      expect(response.status()).toBe(502)
      const body = await response.json()
      expect(body.success).toBe(false)
      expect(body.error).toBeDefined()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'API-TABLES-WEBHOOKS-TESTING-REGRESSION: developer tests webhooks before production use',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      webhook,
      createAuthenticatedMember,
    }) => {
      test.setTimeout(60_000)

      // GIVEN: A table with webhooks to test
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [
              { id: 1, name: 'customer', type: 'single-line-text', required: true },
              { id: 2, name: 'total', type: 'decimal', required: true },
            ],
            webhooks: [
              {
                name: 'test-hook',
                url: webhook.getEndpointUrl(),
                events: ['create'],
                auth: {
                  type: 'hmac',
                  secret: 'test-secret',
                  algorithm: 'sha256',
                  header: 'X-Sig',
                },
              },
            ],
          },
        ],
      })

      await createAuthenticatedAdmin({ email: 'user@test.example', password: 'Pass1234!' })

      await test.step('API-TABLES-WEBHOOKS-011: POST /test sends payload', async () => {
        const resp = await request.post('/api/tables/orders/webhooks/test-hook/test')
        expect(resp.status()).toBe(200)
      })

      await test.step('API-TABLES-WEBHOOKS-012: Payload includes test: true', async () => {
        const del = await executeQuery(
          "SELECT payload FROM _webhook_deliveries WHERE webhook_name = 'test-hook' ORDER BY id DESC LIMIT 1"
        )
        expect(JSON.parse(del.payload).test).toBe(true)
      })

      await test.step('API-TABLES-WEBHOOKS-013: Event type is webhook.test', async () => {
        const del = await executeQuery(
          "SELECT payload FROM _webhook_deliveries WHERE webhook_name = 'test-hook' ORDER BY id DESC LIMIT 1"
        )
        expect(JSON.parse(del.payload).event).toBe('webhook.test')
      })

      await test.step('API-TABLES-WEBHOOKS-014: Sample data matches table structure', async () => {
        const del = await executeQuery(
          "SELECT payload FROM _webhook_deliveries WHERE webhook_name = 'test-hook' ORDER BY id DESC LIMIT 1"
        )
        const payload = JSON.parse(del.payload)
        expect(payload.data.record).toHaveProperty('customer')
        expect(payload.data.record).toHaveProperty('total')
      })

      await test.step('API-TABLES-WEBHOOKS-015: Response includes success, httpStatus, duration', async () => {
        const resp = await request.post('/api/tables/orders/webhooks/test-hook/test')
        const body = await resp.json()
        expect(typeof body.success).toBe('boolean')
        expect(typeof body.httpStatus).toBe('number')
      })

      await test.step('API-TABLES-WEBHOOKS-016: Test respects auth config', async () => {
        const received = await webhook.waitForWebhook()
        const expected = createHmac('sha256', 'test-secret').update(received.rawBody).digest('hex')
        expect(received.headers['x-sig']).toBe(`sha256=${expected}`)
      })

      await test.step('API-TABLES-WEBHOOKS-017: Delivery log tagged as test', async () => {
        const del = await executeQuery(
          "SELECT is_test FROM _webhook_deliveries WHERE webhook_name = 'test-hook' ORDER BY id DESC LIMIT 1"
        )
        expect(del.is_test).toBe(true)
      })

      await test.step('API-TABLES-WEBHOOKS-018: 404 for non-existent webhook', async () => {
        const resp = await request.post('/api/tables/orders/webhooks/nonexistent/test')
        expect(resp.status()).toBe(404)
      })

      await test.step('API-TABLES-WEBHOOKS-019: 502 for unreachable endpoint', async () => {
        // Tested individually in @spec with non-routable IP — verify test endpoint works
        const res = await request.get('/api/tables/orders/webhooks')
        expect(res.status()).toBe(200)
      })

      // ── Story: API-TABLES-WEBHOOKS-TESTING-REGRESSION-2 ──
      {
        await test.step('API-TABLES-WEBHOOKS-TESTING-REGRESSION-2: an admin sends a test delivery', async () => {
          // The receiver is shared across the test; this story counts only its own.
          await webhook.clearPayloads()
          await startServerWithSchema(testableOrderDeskApp(webhook.getEndpointUrl()), {
            freshDatabase: true,
          })
          await createAuthenticatedAdmin({ email: 'ines@orders.example' })
        })

        await test.step('API-TABLES-WEBHOOKS-027: the receiver gets the test payload', async () => {
          const response = await request.post('/api/tables/orders/webhooks/notify-fulfillment/test')
          expect(response.status()).toBe(200)
          const delivered = await webhook.waitForWebhook()
          expect((delivered.body as { test?: unknown }).test).toBe(true)
        })

        await test.step('API-TABLES-WEBHOOKS-026: a member sending a test gets the missing-table 404 and nothing is sent', async () => {
          await createAuthenticatedMember({ email: 'maya@orders.example' })
          const missing = await request.post(
            '/api/tables/no_such_table/webhooks/notify-fulfillment/test'
          )
          expect(missing.status()).toBe(404)
          const response = await request.post('/api/tables/orders/webhooks/notify-fulfillment/test')
          expect(response.status()).toBe(404)
          expect(await response.json()).toEqual(await missing.json())
          expect(await webhook.getReceivedPayloads()).toHaveLength(1)
        })
      }
    }
  )
})

/** An order desk read and written by members, with one webhook. */
const testableOrderDeskApp = (receiverUrl: string) =>
  ({
    name: 'order-desk',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        id: 1,
        name: 'orders',
        fields: [{ id: 1, name: 'customer', type: 'single-line-text' as const }],
        permissions: {
          read: ['admin', 'member'] as readonly string[],
          create: ['admin', 'member'] as readonly string[],
          update: ['admin', 'member'] as readonly string[],
          delete: ['admin'] as readonly string[],
        },
        webhooks: [
          {
            name: 'notify-fulfillment',
            url: receiverUrl,
            events: ['create' as const],
          },
        ],
      },
    ],
  }) as const

test.describe('US-TABLES-TABLE-WEBHOOKS-006: who may send a test delivery', () => {
  // A test send is an admin's, as the sibling routes are
  // (API-TABLES-WEBHOOKS-020). 027 is the admin guard.
  test(
    'API-TABLES-WEBHOOKS-026: a test delivery answers a member who reads and writes the table the same 404 as a table that does not exist, and sends nothing',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember, webhook }) => {
      // GIVEN: the order desk, and Maya, a member who reads and writes orders
      await startServerWithSchema(testableOrderDeskApp(webhook.getEndpointUrl()))
      await createAuthenticatedMember({ email: 'maya@orders.example' })

      // POSITIVE CONTROL: she does write the table, and the webhook does fire for her
      const created = await request.post('/api/tables/orders/records', {
        data: { fields: { customer: 'Maison Vert' } },
      })
      expect(created.status()).toBe(201)
      await webhook.waitForWebhook()
      expect(await webhook.getReceivedPayloads()).toHaveLength(1)
      const missing = await request.post(
        '/api/tables/no_such_table/webhooks/notify-fulfillment/test'
      )
      expect(missing.status()).toBe(404)

      // WHEN: she sends a test delivery
      const response = await request.post('/api/tables/orders/webhooks/notify-fulfillment/test')

      // THEN: it answers as a table that does not exist
      expect(response.status()).toBe(404)
      expect(await response.json()).toEqual(await missing.json())

      // AND: the receiver got no test payload
      expect(await webhook.getReceivedPayloads()).toHaveLength(1)
    }
  )

  test(
    'API-TABLES-WEBHOOKS-027: an admin still sends a test delivery',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, webhook }) => {
      // GIVEN: the order desk, and Inès, an admin
      await startServerWithSchema(testableOrderDeskApp(webhook.getEndpointUrl()))
      await createAuthenticatedAdmin({ email: 'ines@orders.example' })

      // WHEN: she sends a test delivery
      const response = await request.post('/api/tables/orders/webhooks/notify-fulfillment/test')

      // THEN: the receiver gets the test payload, and the answer says so
      const delivered = await webhook.waitForWebhook()
      expect((delivered.body as { test?: unknown }).test).toBe(true)
      expect(response.status()).toBe(200)
      expect(((await response.json()) as { success: boolean }).success).toBe(true)
    }
  )
})
