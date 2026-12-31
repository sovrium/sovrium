/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Webhook Delivery Logs
 *
 * A record write answers once it has committed and delivers its webhooks in
 * the background, so a criterion reading the delivery log first waits for the
 * deliveries it is about to be logged.
 */

/** Wait until the delivery log of the orders webhook `webhookName` lists `count` deliveries. */
async function awaitDeliveriesLogged(
  request: APIRequestContext,
  webhookName: string,
  count = 1
): Promise<void> {
  await expect
    .poll(
      async () => {
        const list = await request.get(`/api/tables/orders/webhooks/${webhookName}/deliveries`)
        return list.ok() ? ((await list.json()) as { totalCount: number }).totalCount : 0
      },
      { timeout: 20_000 }
    )
    .toBeGreaterThanOrEqual(count)
}

test.describe('US-TABLES-TABLE-WEBHOOKS-005: Webhook Delivery Logs', () => {
  test(
    'API-TABLES-WEBHOOKS-001: GET /deliveries returns paginated delivery history',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, webhook }) => {
      // GIVEN: A table with a webhook that has fired multiple times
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
                name: 'notify',
                url: webhook.getEndpointUrl(),
                events: ['create'],
                enabled: true,
              },
            ],
          },
        ],
      })

      await createAuthenticatedAdmin({ email: 'user@test.example', password: 'Pass1234!' })

      // Create multiple records to generate deliveries
      await request.post('/api/tables/orders/records', { data: { fields: { total: 100 } } })
      await request.post('/api/tables/orders/records', { data: { fields: { total: 200 } } })
      await request.post('/api/tables/orders/records', { data: { fields: { total: 300 } } })

      // WHEN: Requesting delivery logs with a limit
      await awaitDeliveriesLogged(request, 'notify', 3)
      const response = await request.get('/api/tables/orders/webhooks/notify/deliveries?limit=2')

      // THEN: Paginated results are returned
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.deliveries).toHaveLength(2)
      expect(body.totalCount).toBeGreaterThanOrEqual(3)
    }
  )

  test(
    'API-TABLES-WEBHOOKS-002: delivery logs include status, httpStatus, attemptCount, timestamps, and duration',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, webhook }) => {
      // GIVEN: A table with a webhook that has fired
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
                name: 'notify',
                url: webhook.getEndpointUrl(),
                events: ['create'],
              },
            ],
          },
        ],
      })

      await createAuthenticatedAdmin({ email: 'user@test.example', password: 'Pass1234!' })
      await request.post('/api/tables/orders/records', { data: { fields: { total: 100 } } })

      // WHEN: Requesting delivery logs
      await awaitDeliveriesLogged(request, 'notify')
      const response = await request.get('/api/tables/orders/webhooks/notify/deliveries')

      // THEN: Each delivery log contains the required fields
      const body = await response.json()
      const delivery = body.deliveries[0]
      expect(delivery.id).toBeDefined()
      expect(delivery.status).toMatch(/^(success|failed)$/)
      expect(delivery.httpStatus).toBeDefined()
      expect(delivery.attemptCount).toBeGreaterThanOrEqual(1)
      expect(delivery.requestedAt).toBeDefined()
      expect(delivery.completedAt).toBeDefined()
      expect(typeof delivery.duration).toBe('number')
    }
  )

  test(
    'API-TABLES-WEBHOOKS-003: filter deliveries by status',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, webhook }) => {
      // GIVEN: Deliveries with mixed success/failure status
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
                name: 'mixed-results',
                url: webhook.getEndpointUrl(),
                events: ['create'],
              },
            ],
          },
        ],
      })

      await createAuthenticatedAdmin({ email: 'user@test.example', password: 'Pass1234!' })
      await request.post('/api/tables/orders/records', { data: { fields: { total: 100 } } })

      // WHEN: Filtering by success status
      await awaitDeliveriesLogged(request, 'mixed-results')
      const response = await request.get(
        '/api/tables/orders/webhooks/mixed-results/deliveries?status=success'
      )

      // THEN: Only successful deliveries are returned
      expect(response.status()).toBe(200)
      const body = await response.json()
      for (const delivery of body.deliveries) {
        expect(delivery.status).toBe('success')
      }
    }
  )

  test(
    'API-TABLES-WEBHOOKS-004: cursor-based pagination for delivery logs',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, webhook }) => {
      // GIVEN: Multiple deliveries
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
                name: 'paginated-hook',
                url: webhook.getEndpointUrl(),
                events: ['create'],
              },
            ],
          },
        ],
      })

      await createAuthenticatedAdmin({ email: 'user@test.example', password: 'Pass1234!' })

      // Create several records
      for (let i = 1; i <= 5; i++) {
        await request.post('/api/tables/orders/records', { data: { fields: { total: i * 100 } } })
      }

      // WHEN: Requesting first page
      await awaitDeliveriesLogged(request, 'paginated-hook', 5)
      const page1 = await request.get(
        '/api/tables/orders/webhooks/paginated-hook/deliveries?limit=2'
      )
      const page1Body = await page1.json()

      // THEN: A nextCursor is returned for pagination
      expect(page1Body.deliveries).toHaveLength(2)
      expect(page1Body.nextCursor).toBeDefined()

      // WHEN: Requesting second page using cursor
      const page2 = await request.get(
        `/api/tables/orders/webhooks/paginated-hook/deliveries?limit=2&cursor=${page1Body.nextCursor}`
      )
      const page2Body = await page2.json()

      // THEN: Different deliveries are returned
      expect(page2Body.deliveries).toHaveLength(2)
      expect(page2Body.deliveries[0].id).not.toBe(page1Body.deliveries[0].id)
    }
  )

  test(
    'API-TABLES-WEBHOOKS-005: GET /deliveries/:id returns full delivery details',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, webhook }) => {
      // GIVEN: A webhook delivery exists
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
                name: 'detail-hook',
                url: webhook.getEndpointUrl(),
                events: ['create'],
              },
            ],
          },
        ],
      })

      await createAuthenticatedAdmin({ email: 'user@test.example', password: 'Pass1234!' })
      await request.post('/api/tables/orders/records', { data: { fields: { total: 500 } } })

      // Get the delivery ID
      await awaitDeliveriesLogged(request, 'detail-hook')
      const listResp = await request.get(
        '/api/tables/orders/webhooks/detail-hook/deliveries?limit=1'
      )
      const listBody = await listResp.json()
      const deliveryId = listBody.deliveries[0].id

      // WHEN: Requesting full details for a specific delivery
      const response = await request.get(
        `/api/tables/orders/webhooks/detail-hook/deliveries/${deliveryId}`
      )

      // THEN: Full delivery details are returned including request and response bodies
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.id).toBe(deliveryId)
      expect(body.webhookName).toBe('detail-hook')
      expect(body.event).toBe('record.create')
      expect(body.requestedAt).toBeDefined()
    }
  )

  test(
    'API-TABLES-WEBHOOKS-006: POST /deliveries/:id/retry re-sends the original payload',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A failed webhook delivery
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
                name: 'retry-hook',
                url: mockServer.getApiStatusUrl(500),
                events: ['create'],
                retry: { maxAttempts: 0 },
              },
            ],
          },
        ],
      })

      await createAuthenticatedAdmin({ email: 'user@test.example', password: 'Pass1234!' })
      await request.post('/api/tables/orders/records', { data: { fields: { total: 100 } } })

      await awaitDeliveriesLogged(request, 'retry-hook')
      const listResp = await request.get(
        '/api/tables/orders/webhooks/retry-hook/deliveries?limit=1'
      )
      const deliveryId = (await listResp.json()).deliveries[0].id

      // WHEN: Manually retrying the failed delivery
      const retryResp = await request.post(
        `/api/tables/orders/webhooks/retry-hook/deliveries/${deliveryId}/retry`
      )

      // THEN: The retry is initiated
      expect(retryResp.status()).toBe(200)
      const retryBody = await retryResp.json()
      expect(retryBody.success).toBeDefined()
    }
  )

  test(
    'API-TABLES-WEBHOOKS-007: manual retry creates a new delivery log entry',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A failed webhook delivery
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
                name: 'new-entry-hook',
                url: mockServer.getApiStatusUrl(500),
                events: ['create'],
                retry: { maxAttempts: 0 },
              },
            ],
          },
        ],
      })

      await createAuthenticatedAdmin({ email: 'user@test.example', password: 'Pass1234!' })
      await request.post('/api/tables/orders/records', { data: { fields: { total: 100 } } })

      // Count deliveries before retry
      await awaitDeliveriesLogged(request, 'new-entry-hook')
      const beforeResp = await request.get('/api/tables/orders/webhooks/new-entry-hook/deliveries')
      const beforeCount = (await beforeResp.json()).totalCount

      // Get delivery ID and retry
      const listResp = await request.get(
        '/api/tables/orders/webhooks/new-entry-hook/deliveries?limit=1'
      )
      const deliveryId = (await listResp.json()).deliveries[0].id
      await request.post(
        `/api/tables/orders/webhooks/new-entry-hook/deliveries/${deliveryId}/retry`
      )

      // WHEN: Checking delivery logs after retry
      const afterResp = await request.get('/api/tables/orders/webhooks/new-entry-hook/deliveries')
      const afterCount = (await afterResp.json()).totalCount

      // THEN: A new delivery entry was created
      expect(afterCount).toBeGreaterThan(beforeCount)
    }
  )

  test(
    'API-TABLES-WEBHOOKS-008: returns 404 for non-existent webhook or delivery',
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

      // WHEN: Requesting deliveries for a non-existent webhook
      const webhookResp = await request.get('/api/tables/orders/webhooks/nonexistent/deliveries')

      // THEN: 404 is returned
      expect(webhookResp.status()).toBe(404)

      // WHEN: Requesting a specific non-existent delivery
      const deliveryResp = await request.get(
        '/api/tables/orders/webhooks/real-hook/deliveries/del_nonexistent'
      )

      // THEN: 404 is returned
      expect(deliveryResp.status()).toBe(404)
    }
  )

  test(
    'API-TABLES-WEBHOOKS-009: the delivery list shows a delivery that has just settled',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, webhook }) => {
      // GIVEN: A table with a webhook that has fired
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
                name: 'retention-hook',
                url: webhook.getEndpointUrl(),
                events: ['create'],
              },
            ],
          },
        ],
      })

      await createAuthenticatedAdmin({ email: 'user@test.example', password: 'Pass1234!' })
      await request.post('/api/tables/orders/records', { data: { fields: { total: 100 } } })

      // WHEN: Requesting delivery logs
      await awaitDeliveriesLogged(request, 'retention-hook')
      const response = await request.get('/api/tables/orders/webhooks/retention-hook/deliveries')

      // THEN: The delivery that just settled is listed
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.deliveries.length).toBeGreaterThanOrEqual(1)
    }
  )

  test(
    'API-TABLES-WEBHOOKS-010: returns 401 for unauthenticated requests',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, webhook }) => {
      // GIVEN: A table with a webhook (user is NOT authenticated)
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
                name: 'auth-required-hook',
                url: webhook.getEndpointUrl(),
                events: ['create'],
              },
            ],
          },
        ],
      })

      // WHEN: Requesting delivery logs without authentication
      const response = await request.get(
        '/api/tables/orders/webhooks/auth-required-hook/deliveries'
      )

      // THEN: 401 Unauthorized is returned
      expect(response.status()).toBe(401)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'API-TABLES-WEBHOOKS-REGRESSION: developer views delivery logs and retries failed deliveries',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      webhook,
      createAuthenticatedMember,
    }) => {
      test.setTimeout(60_000)

      // GIVEN: A table with webhooks that have generated delivery logs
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
                name: 'log-hook',
                url: webhook.getEndpointUrl(),
                events: ['create'],
              },
            ],
          },
        ],
      })

      await createAuthenticatedAdmin({ email: 'user@test.example', password: 'Pass1234!' })
      await request.post('/api/tables/orders/records', { data: { fields: { total: 100 } } })
      await request.post('/api/tables/orders/records', { data: { fields: { total: 200 } } })

      await test.step('API-TABLES-WEBHOOKS-001: GET /deliveries returns paginated history', async () => {
        await awaitDeliveriesLogged(request, 'log-hook', 2)
        const resp = await request.get('/api/tables/orders/webhooks/log-hook/deliveries?limit=1')
        expect(resp.status()).toBe(200)
        const body = await resp.json()
        expect(body.deliveries).toHaveLength(1)
      })

      await test.step('API-TABLES-WEBHOOKS-002: Logs include required fields', async () => {
        const resp = await request.get('/api/tables/orders/webhooks/log-hook/deliveries?limit=1')
        const del = (await resp.json()).deliveries[0]
        expect(del.status).toBeDefined()
        expect(del.attemptCount).toBeGreaterThanOrEqual(1)
      })

      await test.step('API-TABLES-WEBHOOKS-003: Filter by status', async () => {
        const resp = await request.get(
          '/api/tables/orders/webhooks/log-hook/deliveries?status=success'
        )
        expect(resp.status()).toBe(200)
      })

      await test.step('API-TABLES-WEBHOOKS-004: Cursor-based pagination', async () => {
        const resp = await request.get('/api/tables/orders/webhooks/log-hook/deliveries?limit=1')
        const body = await resp.json()
        if (body.nextCursor) {
          const page2 = await request.get(
            `/api/tables/orders/webhooks/log-hook/deliveries?limit=1&cursor=${body.nextCursor}`
          )
          expect(page2.status()).toBe(200)
        }
      })

      await test.step('API-TABLES-WEBHOOKS-005: GET /deliveries/:id returns details', async () => {
        const list = await request.get('/api/tables/orders/webhooks/log-hook/deliveries?limit=1')
        const deliveryId = (await list.json()).deliveries[0].id
        const resp = await request.get(
          `/api/tables/orders/webhooks/log-hook/deliveries/${deliveryId}`
        )
        expect(resp.status()).toBe(200)
      })

      await test.step('API-TABLES-WEBHOOKS-006: POST /retry re-sends payload', async () => {
        const list = await request.get('/api/tables/orders/webhooks/log-hook/deliveries?limit=1')
        const deliveryId = (await list.json()).deliveries[0].id
        const resp = await request.post(
          `/api/tables/orders/webhooks/log-hook/deliveries/${deliveryId}/retry`
        )
        expect(resp.status()).toBe(200)
      })

      await test.step('API-TABLES-WEBHOOKS-007: Manual retry creates new entry', async () => {
        const resp = await request.get('/api/tables/orders/webhooks/log-hook/deliveries')
        expect((await resp.json()).totalCount).toBeGreaterThanOrEqual(2)
      })

      await test.step('API-TABLES-WEBHOOKS-008: 404 for non-existent webhook', async () => {
        const resp = await request.get('/api/tables/orders/webhooks/nonexistent/deliveries')
        expect(resp.status()).toBe(404)
      })

      await test.step('API-TABLES-WEBHOOKS-009: a just-settled delivery is listed', async () => {
        const resp = await request.get('/api/tables/orders/webhooks/log-hook/deliveries')
        expect((await resp.json()).deliveries.length).toBeGreaterThanOrEqual(1)
      })

      await test.step('API-TABLES-WEBHOOKS-010: 401 for unauthenticated', async () => {
        // Tested individually in @spec — verify authenticated access works here
        const res = await request.get('/api/tables/orders/webhooks/log-hook/deliveries')
        expect(res.status()).toBe(200)
      })

      // ── Story: API-TABLES-WEBHOOKS-REGRESSION-2 ──
      {
        const { deliveryId } =
          await test.step('API-TABLES-WEBHOOKS-REGRESSION-2: an admin opens and retries a delivery', async () => {
            // The receiver is shared across the test; this story counts only its own.
            await webhook.clearPayloads()
            await startServerWithSchema(orderDeskApp(webhook.getEndpointUrl()), {
              freshDatabase: true,
            })
            const deliveryId = await fileOneOrder(request, createAuthenticatedAdmin)
            await webhook.waitForWebhook()
            return { deliveryId }
          })

        await test.step('API-TABLES-WEBHOOKS-025: the delivery opens and its retry reaches the receiver', async () => {
          const detail = await request.get(
            `/api/tables/orders/webhooks/notify-fulfillment/deliveries/${deliveryId}`
          )
          expect(detail.status()).toBe(200)
          const retry = await request.post(
            `/api/tables/orders/webhooks/notify-fulfillment/deliveries/${deliveryId}/retry`
          )
          expect(retry.status()).toBe(200)
          await expect.poll(async () => (await webhook.getReceivedPayloads()).length).toBe(2)
        })

        await test.step('API-TABLES-WEBHOOKS-022: a member gets the missing-table 404 on the delivery list', async () => {
          await createAuthenticatedMember({ email: 'maya@orders.example' })
          expect((await request.get('/api/tables/orders/records')).status()).toBe(200)
          const missing = await request.get(deliveryUrl('no_such_table'))
          expect(missing.status()).toBe(404)
          const response = await request.get(deliveryUrl('orders'))
          expect(response.status()).toBe(404)
          expect(await response.json()).toEqual(await missing.json())
        })

        await test.step('API-TABLES-WEBHOOKS-023: a member gets the missing-table 404 on one delivery', async () => {
          const missing = await request.get(`${deliveryUrl('no_such_table')}/${deliveryId}`)
          expect(missing.status()).toBe(404)
          const response = await request.get(`${deliveryUrl('orders')}/${deliveryId}`)
          expect(response.status()).toBe(404)
          expect(await response.json()).toEqual(await missing.json())
        })

        await test.step('API-TABLES-WEBHOOKS-024: a member retrying gets the missing-table 404 and nothing is sent', async () => {
          const missing = await request.post(`${deliveryUrl('no_such_table')}/${deliveryId}/retry`)
          expect(missing.status()).toBe(404)
          const response = await request.post(`${deliveryUrl('orders')}/${deliveryId}/retry`)
          expect(response.status()).toBe(404)
          expect(await response.json()).toEqual(await missing.json())
          expect(await webhook.getReceivedPayloads()).toHaveLength(2)
        })
      }
    }
  )
})

/**
 * An order desk read and written by members, with one webhook. Every delivery
 * row stores the webhook URL — for many receivers a credential in its own
 * right — and the record it carried.
 */
const orderDeskApp = (receiverUrl: string) =>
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
            retry: { maxAttempts: 0 },
          },
        ],
      },
    ],
  }) as const

/**
 * Inès, an admin, files one order — which fires the webhook once — and reads
 * the id of the delivery it left. The caller then signs in as someone else.
 */
const fileOneOrder = async (
  request: Parameters<Parameters<typeof test>[2]>[0]['request'],
  createAuthenticatedAdmin: (data?: { email?: string }) => Promise<unknown>
): Promise<string> => {
  await createAuthenticatedAdmin({ email: 'ines@orders.example' })
  const created = await request.post('/api/tables/orders/records', {
    data: { fields: { customer: 'Atelier Brun' } },
  })
  expect(created.status()).toBe(201)
  await awaitDeliveriesLogged(request, 'notify-fulfillment')
  const list = await request.get('/api/tables/orders/webhooks/notify-fulfillment/deliveries')
  expect(list.status()).toBe(200)
  const { deliveries } = (await list.json()) as { deliveries: { id: string }[] }
  expect(deliveries).toHaveLength(1)
  return deliveries[0]!.id
}

test.describe('US-TABLES-TABLE-WEBHOOKS-005: who may read and retry deliveries', () => {
  // The delivery log and its retry are an admin's, as the sibling routes are
  // (API-TABLES-WEBHOOKS-020). 025 is the admin guard.
  test(
    'API-TABLES-WEBHOOKS-022: the delivery list answers a member who reads and writes the table the same 404 as a table that does not exist',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      webhook,
    }) => {
      // GIVEN: one order filed, and Maya, a member who reads and writes orders
      await startServerWithSchema(orderDeskApp(webhook.getEndpointUrl()))
      await fileOneOrder(request, createAuthenticatedAdmin)
      await createAuthenticatedMember({ email: 'maya@orders.example' })

      // POSITIVE CONTROL: she does read the orders table
      expect((await request.get('/api/tables/orders/records')).status()).toBe(200)
      const missing = await request.get(
        '/api/tables/no_such_table/webhooks/notify-fulfillment/deliveries'
      )
      expect(missing.status()).toBe(404)

      // WHEN: she lists the webhook's deliveries
      const response = await request.get(
        '/api/tables/orders/webhooks/notify-fulfillment/deliveries'
      )

      // THEN: it answers as a table that does not exist, naming no URL or token
      expect(response.status()).toBe(404)
      expect(await response.json()).toEqual(await missing.json())
    }
  )

  test(
    'API-TABLES-WEBHOOKS-023: one delivery answers a member who reads and writes the table the same 404 as a table that does not exist',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      webhook,
    }) => {
      // GIVEN: one order filed and its delivery id, and Maya, a member
      await startServerWithSchema(orderDeskApp(webhook.getEndpointUrl()))
      const deliveryId = await fileOneOrder(request, createAuthenticatedAdmin)
      await createAuthenticatedMember({ email: 'maya@orders.example' })

      // POSITIVE CONTROL: she does read the orders table
      expect((await request.get('/api/tables/orders/records')).status()).toBe(200)
      const missing = await request.get(
        `/api/tables/no_such_table/webhooks/notify-fulfillment/deliveries/${deliveryId}`
      )
      expect(missing.status()).toBe(404)

      // WHEN: she opens that delivery
      const response = await request.get(
        `/api/tables/orders/webhooks/notify-fulfillment/deliveries/${deliveryId}`
      )

      // THEN: it answers as a table that does not exist, naming no URL or token
      expect(response.status()).toBe(404)
      expect(await response.json()).toEqual(await missing.json())
    }
  )

  test(
    'API-TABLES-WEBHOOKS-024: retrying a delivery answers a member who reads and writes the table the same 404 as a table that does not exist, and sends nothing',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      webhook,
    }) => {
      // GIVEN: one order filed — the receiver got it once — and Maya, a member
      await startServerWithSchema(orderDeskApp(webhook.getEndpointUrl()))
      const deliveryId = await fileOneOrder(request, createAuthenticatedAdmin)
      await webhook.waitForWebhook()
      expect(await webhook.getReceivedPayloads()).toHaveLength(1)
      await createAuthenticatedMember({ email: 'maya@orders.example' })

      // POSITIVE CONTROL: she does write the orders table
      const created = await request.post('/api/tables/orders/records', {
        data: { fields: { customer: 'Maison Vert' } },
      })
      expect(created.status()).toBe(201)
      await webhook.waitForWebhook((p) => JSON.stringify(p.body).includes('Maison Vert'))
      const missing = await request.post(
        `/api/tables/no_such_table/webhooks/notify-fulfillment/deliveries/${deliveryId}/retry`
      )
      expect(missing.status()).toBe(404)

      // WHEN: she retries the first delivery
      const response = await request.post(
        `/api/tables/orders/webhooks/notify-fulfillment/deliveries/${deliveryId}/retry`
      )

      // THEN: it answers as a table that does not exist
      expect(response.status()).toBe(404)
      expect(await response.json()).toEqual(await missing.json())

      // AND: the receiver got no third request
      expect(await webhook.getReceivedPayloads()).toHaveLength(2)
    }
  )

  test(
    'API-TABLES-WEBHOOKS-025: an admin still lists, opens and retries a delivery',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, webhook }) => {
      // GIVEN: one order filed by Inès, an admin
      await startServerWithSchema(orderDeskApp(webhook.getEndpointUrl()))
      const deliveryId = await fileOneOrder(request, createAuthenticatedAdmin)
      await webhook.waitForWebhook()

      // WHEN: she opens the delivery
      const detail = await request.get(
        `/api/tables/orders/webhooks/notify-fulfillment/deliveries/${deliveryId}`
      )

      // THEN: it answers with the delivery to the declared URL
      expect(detail.status()).toBe(200)
      const delivery = (await detail.json()) as { id: string; url: string; event: string }
      expect(delivery.id).toBe(deliveryId)
      expect(delivery.event).toBe('record.create')
      expect(delivery.url).toBe(webhook.getEndpointUrl())

      // WHEN: she retries it
      const retry = await request.post(
        `/api/tables/orders/webhooks/notify-fulfillment/deliveries/${deliveryId}/retry`
      )

      // THEN: the receiver gets the order a second time, and the log holds two deliveries
      expect(retry.status()).toBe(200)
      await expect.poll(async () => (await webhook.getReceivedPayloads()).length).toBe(2)
      const list = await request.get('/api/tables/orders/webhooks/notify-fulfillment/deliveries')
      expect(((await list.json()) as { deliveries: unknown[] }).deliveries).toHaveLength(2)
    }
  )
})

/** The delivery list of the order desk's webhook, on `table`. */
const deliveryUrl = (table: string) => `/api/tables/${table}/webhooks/notify-fulfillment/deliveries`
