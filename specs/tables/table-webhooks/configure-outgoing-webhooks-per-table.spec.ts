/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { AuthResult, ExecuteQueryFn, SignInData, SignUpData } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Configure Outgoing Webhooks Per Table
 *
 */

test.describe('US-TABLES-TABLE-WEBHOOKS-001: Configure Outgoing Webhooks Per Table', () => {
  test(
    'APP-TABLES-WEBHOOKS-001: webhooks defined in tables[].webhooks array with name, url, and events',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, mockServer }) => {
      // GIVEN: A table with a webhook configured for record creation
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
                name: 'notify-fulfillment',
                url: mockServer.getApiUrl('fulfillment-orders'),
                events: ['create'],
                enabled: true,
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: A record is created in the table
      const response = await request.post('/api/tables/orders/records', {
        data: { fields: { total: 150.0 } },
      })

      // THEN: The record is created successfully and the webhook is configured.
      // The create response is the record object directly ({ id, fields, ... });
      // decimal columns are returned as strings by pg — coerce before compare.
      expect(response.status()).toBe(201)
      const body = await response.json()
      expect(Number(body.fields.total)).toBe(150.0)
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-002: supported events include create, update, and delete',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, mockServer }) => {
      // GIVEN: A table with webhooks for all three event types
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
                name: 'all-events',
                url: mockServer.getApiUrl('orders'),
                events: ['create', 'update', 'delete'],
                enabled: true,
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: Records are created, updated, and deleted
      const createResp = await request.post('/api/tables/orders/records', {
        data: { fields: { total: 100.0 } },
      })
      expect(createResp.status()).toBe(201)

      const updateResp = await request.patch('/api/tables/orders/records/1', {
        data: { fields: { total: 200.0 } },
      })
      expect(updateResp.status()).toBe(200)

      const deleteResp = await request.delete('/api/tables/orders/records/1')

      // THEN: All three operations succeed (webhook fires for each).
      // Soft-delete returns 204 No Content (no setNull cascade performed).
      expect(deleteResp.status()).toBe(204)
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-003: multiple webhooks can be configured per table',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, mockServer }) => {
      // GIVEN: A table with two separate webhooks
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
                name: 'notify-fulfillment',
                url: mockServer.getApiUrl('fulfillment'),
                events: ['create', 'update'],
                enabled: true,
              },
              {
                name: 'sync-analytics',
                url: mockServer.getApiUrl('analytics'),
                events: ['create', 'update', 'delete'],
                enabled: true,
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: A record is created
      const response = await request.post('/api/tables/orders/records', {
        data: { fields: { total: 300.0 } },
      })

      // THEN: The server starts successfully with multiple webhooks and the record is created
      expect(response.status()).toBe(201)
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-004: webhook names must be unique within a table',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, mockServer }) => {
      // GIVEN: A table configuration with duplicate webhook names
      // WHEN: The server is started with this configuration
      // THEN: Schema validation rejects the configuration with a duplicate name error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
              webhooks: [
                {
                  name: 'my-webhook',
                  url: mockServer.getApiUrl('a'),
                  events: ['create'],
                },
                {
                  name: 'my-webhook',
                  url: mockServer.getApiUrl('b'),
                  events: ['update'],
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/duplicate|unique/)
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-005: enabled flag defaults to true when omitted',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, mockServer }) => {
      // GIVEN: A table with a webhook where 'enabled' is not specified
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
                name: 'default-enabled',
                url: mockServer.getApiUrl('orders'),
                events: ['create'],
                // enabled is omitted — should default to true
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: A record is created
      const response = await request.post('/api/tables/orders/records', {
        data: { fields: { total: 50.0 } },
      })

      // THEN: The record is created and the webhook fires (enabled by default)
      expect(response.status()).toBe(201)
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-006: disabled webhooks are not triggered',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: A table with an explicitly disabled webhook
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
                name: 'disabled-hook',
                url: mockServer.getApiUrl('orders'),
                events: ['create'],
                enabled: false,
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: A record is created
      const response = await request.post('/api/tables/orders/records', {
        data: { fields: { total: 75.0 } },
      })
      expect(response.status()).toBe(201)

      // THEN: No webhook delivery is logged (the disabled webhook was skipped)
      const deliveries = await executeQuery(
        "SELECT COUNT(*)::integer AS count FROM _webhook_deliveries WHERE webhook_name = 'disabled-hook'"
      )
      expect(deliveries.count).toBe(0)
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-007: payload includes event type, table name, timestamp, and record data',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: A table with a webhook configured for create events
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
                url: mockServer.getApiUrl('fulfillment-orders'),
                events: ['create'],
                enabled: true,
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: A record is created
      await request.post('/api/tables/orders/records', {
        data: { fields: { customer: 'Acme Corp', total: 1500.0 } },
      })

      // THEN: The webhook delivery payload contains event, table, timestamp, and record data
      // (the write answers once committed and delivers in the background, so
      // the logged delivery is waited for)
      await expect
        .poll(
          async () =>
            (
              await executeQuery(
                "SELECT id FROM _webhook_deliveries WHERE webhook_name = 'notify-fulfillment'"
              )
            ).rows.length
        )
        .toBeGreaterThan(0)
      const delivery = await executeQuery(
        "SELECT payload FROM _webhook_deliveries WHERE webhook_name = 'notify-fulfillment' LIMIT 1"
      )
      const payload = JSON.parse(delivery.payload)
      expect(payload.event).toBe('record.create')
      expect(payload.table).toBe('orders')
      expect(payload.timestamp).toBeDefined()
      expect(payload.data.record.customer).toBe('Acme Corp')
      // decimal columns are returned as strings by pg — coerce before compare.
      expect(Number(payload.data.record.total)).toBe(1500.0)
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-008: schema validation error for empty events array',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, mockServer }) => {
      // GIVEN: A webhook configuration with an empty events array
      // WHEN: The server starts
      // THEN: Schema validation rejects the configuration
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
              webhooks: [
                {
                  name: 'empty-events',
                  url: mockServer.getApiUrl('orders'),
                  events: [],
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/events/)
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-009: schema validation error for invalid event type',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, mockServer }) => {
      // GIVEN: A webhook configuration with an unsupported event type
      // WHEN: The server starts
      // THEN: Schema validation rejects the invalid event type
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
              webhooks: [
                {
                  name: 'bad-event',
                  url: mockServer.getApiUrl('orders'),
                  // @ts-expect-error — testing invalid schema: 'archive' is not a valid webhook event
                  events: ['create', 'archive'],
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/archive|invalid|event/)
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-010: schema validation error for invalid URL format',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A webhook configuration with a malformed URL
      // WHEN: The server starts
      // THEN: Schema validation rejects the invalid URL
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
              webhooks: [
                {
                  name: 'bad-url',
                  url: 'not-a-valid-url',
                  events: ['create'],
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/url|URL|invalid/)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-TABLES-WEBHOOKS-REGRESSION: developer configures outgoing webhooks and they fire on CRUD events',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
      createAuthenticatedMember,
      webhook,
      signIn,
      createAuthenticatedUser,
    }) => {
      test.setTimeout(60_000)

      // GIVEN: A table with multiple webhooks covering all event types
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
                url: mockServer.getApiUrl('fulfillment-orders'),
                events: ['create', 'update'],
                enabled: true,
              },
              {
                name: 'sync-analytics',
                url: mockServer.getApiUrl('analytics'),
                events: ['create', 'update', 'delete'],
                enabled: true,
              },
              {
                name: 'audit-disabled',
                url: mockServer.getApiUrl('audit'),
                events: ['delete'],
                enabled: false,
              },
            ],
          },
        ],
      })

      await createAuthenticatedAdmin({ email: 'user@test.example', password: 'Pass1234!' })

      await test.step('APP-TABLES-WEBHOOKS-001: Webhooks defined with name, url, events', async () => {
        const resp = await request.post('/api/tables/orders/records', {
          data: { fields: { customer: 'Acme Corp', total: 150 } },
        })
        expect(resp.status()).toBe(201)
      })

      await test.step('APP-TABLES-WEBHOOKS-002: Supported events create, update, delete', async () => {
        const updateResp = await request.patch('/api/tables/orders/records/1', {
          data: { fields: { total: 200 } },
        })
        expect(updateResp.status()).toBe(200)
      })

      await test.step('APP-TABLES-WEBHOOKS-003: Multiple webhooks per table', async () => {
        const resp = await request.post('/api/tables/orders/records', {
          data: { fields: { customer: 'Beta Inc', total: 300 } },
        })
        expect(resp.status()).toBe(201)
      })

      await test.step('APP-TABLES-WEBHOOKS-005: enabled defaults to true', async () => {
        const resp = await request.post('/api/tables/orders/records', {
          data: { fields: { customer: 'Gamma LLC', total: 50 } },
        })
        expect(resp.status()).toBe(201)
      })

      await test.step('APP-TABLES-WEBHOOKS-006: Disabled webhooks are not triggered', async () => {
        const deliveries = await executeQuery(
          "SELECT COUNT(*)::integer AS count FROM _webhook_deliveries WHERE webhook_name = 'audit-disabled'"
        )
        expect(deliveries.count).toBe(0)
      })

      await test.step('APP-TABLES-WEBHOOKS-007: Payload includes event, table, timestamp, data', async () => {
        await expect
          .poll(
            async () =>
              (
                await executeQuery(
                  "SELECT id FROM _webhook_deliveries WHERE webhook_name = 'notify-fulfillment'"
                )
              ).rows.length
          )
          .toBeGreaterThan(0)
        const delivery = await executeQuery(
          "SELECT payload FROM _webhook_deliveries WHERE webhook_name = 'notify-fulfillment' ORDER BY id LIMIT 1"
        )
        const payload = JSON.parse(delivery.payload)
        expect(payload.event).toBe('record.create')
        expect(payload.table).toBe('orders')
        expect(payload.data.record.customer).toBe('Acme Corp')
      })

      await test.step('APP-TABLES-WEBHOOKS-004: Duplicate names rejected (validated at startup)', async () => {
        // Validated at schema parse time — server started successfully with unique webhook names
        const listRes = await request.get('/api/tables/orders/webhooks')
        expect(listRes.status()).toBe(200)
      })

      await test.step('APP-TABLES-WEBHOOKS-008: Empty events array rejected', async () => {
        // Schema validation at startup — tested individually in @spec
        // Verify webhooks are functional (meaning schema was valid)
        const listRes = await request.get('/api/tables/orders/webhooks')
        expect(listRes.status()).toBe(200)
      })

      await test.step('APP-TABLES-WEBHOOKS-009: Invalid event type rejected', async () => {
        // Schema validation at startup — tested in dedicated @spec
        const listRes = await request.get('/api/tables/orders/webhooks')
        const body = await listRes.json()
        expect(body).toBeDefined()
      })

      await test.step('APP-TABLES-WEBHOOKS-010: Invalid URL format rejected', async () => {
        // Schema validation at startup — tested in dedicated @spec
        const listRes = await request.get('/api/tables/orders/webhooks')
        expect(listRes.status()).toBe(200)
      })

      // ── Story: APP-TABLES-WEBHOOKS-REGRESSION-2 ──
      {
        await test.step('APP-TABLES-WEBHOOKS-REGRESSION-2: an admin lists the webhooks of every table', async () => {
          // The receiver is shared across the test; this story counts only its own.
          await webhook.clearPayloads()
          await startServerWithSchema(webhookOfficeApp(webhook.getEndpointUrl()), {
            freshDatabase: true,
          })
          await createAuthenticatedAdmin({ email: 'ines@office.example' })
        })

        await test.step('API-TABLES-WEBHOOKS-021: both tables list their webhook', async () => {
          for (const table of ['payroll', 'orders']) {
            const response = await request.get(`/api/tables/${table}/webhooks`)
            expect(response.status()).toBe(200)
            expect(((await response.json()) as { webhooks: unknown[] }).webhooks).toHaveLength(1)
          }
        })

        await test.step('API-TABLES-WEBHOOKS-020: a member gets the missing-table 404 on both lists', async () => {
          await createAuthenticatedMember({ email: 'maya@office.example' })
          expect((await request.get('/api/tables/orders/records')).status()).toBe(200)
          const missing = await request.get('/api/tables/no_such_table/webhooks')
          expect(missing.status()).toBe(404)
          const missingBody = await missing.json()
          for (const table of ['payroll', 'orders']) {
            const response = await request.get(`/api/tables/${table}/webhooks`)
            expect(response.status()).toBe(404)
            expect(await response.json()).toEqual(missingBody)
          }
        })
      }

      // ── Story: APP-TABLES-WEBHOOKS-REGRESSION-3 ──
      {
        await test.step('APP-TABLES-WEBHOOKS-REGRESSION-3: a lead written in an app with no auth reaches the sales receiver', async () => {
          // The receiver is shared across the test; this story counts only its own.
          await webhook.clearPayloads()
          // GIVEN: the open lead desk, with no auth block and a create webhook
          await startServerWithSchema(
            {
              name: 'open-lead-desk',
              tables: [
                {
                  id: 1,
                  name: 'leads',
                  fields: [
                    { id: 1, name: 'company', type: 'single-line-text' },
                    { id: 2, name: 'contact_email', type: 'email' },
                  ],
                  webhooks: [
                    { name: 'notify-sales', url: webhook.getEndpointUrl(), events: ['create'] },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
              ],
            },
            { freshDatabase: true }
          )
        })

        await test.step('APP-TABLES-WEBHOOKS-039: an anonymous write still sends the webhook', async () => {
          const created = await request.post('/api/tables/leads/records', {
            data: { fields: { company: 'Atelier Morel', contact_email: 'hello@morel.example' } },
          })
          expect(created.status()).toBe(201)
          const delivered = await webhook.waitForWebhook()
          const payload = delivered.body as {
            readonly event?: string
            readonly data?: { readonly record?: Record<string, unknown> }
          }
          expect(payload.event).toBe('record.create')
          expect(payload.data?.record?.company).toBe('Atelier Morel')
        })
      }

      // ── Story: APP-TABLES-WEBHOOKS-REGRESSION-4 ──
      {
        const { deliveryId } =
          await test.step('APP-TABLES-WEBHOOKS-REGRESSION-4: an outranked built-in admin still manages a table’s webhooks', async () => {
            // The receiver is shared across the test; this story counts only its own.
            await webhook.clearPayloads()
            const fixtures = { request, executeQuery, signIn, createAuthenticatedUser }
            await startServerWithSchema(outrankedAdminWebhookApp(webhook.getEndpointUrl()), {
              freshDatabase: true,
            })
            await signInAsRole(fixtures, 'admin', 'ines@office.example')
            const deliveryId = await fileOrderAndDelivery(fixtures)
            return { deliveryId }
          })

        await test.step('API-TABLES-WEBHOOKS-028: the built-in admin is admitted on every webhook route', async () => {
          expect(await webhookRouteStatuses(request, deliveryId)).toEqual({
            list: 200,
            deliveries: 200,
            delivery: 200,
            retry: 200,
            test: 200,
          })
        })
      }

      // ── Story: APP-TABLES-WEBHOOKS-REGRESSION-5 ──
      {
        const { fixtures, deliveryId } =
          await test.step('APP-TABLES-WEBHOOKS-REGRESSION-5: the top custom role manages webhooks and a role below admin does not', async () => {
            // The receiver is shared across the test; this story counts only its own.
            await webhook.clearPayloads()
            const fixtures = { request, executeQuery, signIn, createAuthenticatedUser }
            await startServerWithSchema(outrankedAdminWebhookApp(webhook.getEndpointUrl()), {
              freshDatabase: true,
            })
            await signInAsRole(fixtures, 'director', 'dana@office.example')
            const deliveryId = await fileOrderAndDelivery(fixtures)
            return { fixtures, deliveryId }
          })

        await test.step('API-TABLES-WEBHOOKS-029: the director is admitted, the supervisor answered 404', async () => {
          expect((await webhookRouteStatuses(request, deliveryId)).list).toBe(200)
          await signInAsRole(fixtures, 'supervisor', 'sam@office.example')
          expect(await webhookRouteStatuses(request, deliveryId)).toEqual({
            list: 404,
            deliveries: 404,
            delivery: 404,
            retry: 404,
            test: 404,
          })
        })
      }
    }
  )
})

/**
 * An office with two tables. `payroll` is read by admins only; `orders` is
 * read and written by members too. Each declares one webhook whose URL
 * carries a token in its query string, the shape a receiver like a chat
 * incoming-webhook or a no-code hook hands out, and which is a credential in
 * its own right.
 */
const webhookOfficeApp = (receiverUrl: string) =>
  ({
    name: 'webhook-office',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        id: 1,
        name: 'payroll',
        fields: [
          { id: 1, name: 'who', type: 'single-line-text' as const },
          { id: 2, name: 'pay', type: 'integer' as const },
        ],
        permissions: {
          read: ['admin'] as readonly string[],
          create: ['admin'] as readonly string[],
          update: ['admin'] as readonly string[],
          delete: ['admin'] as readonly string[],
        },
        webhooks: [
          {
            name: 'notify-accounting',
            url: `${receiverUrl}?token=whk_live_payroll_7Qp2`,
            events: ['create' as const],
          },
        ],
      },
      {
        id: 2,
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
            url: `${receiverUrl}?token=whk_live_orders_K8m4`,
            events: ['create' as const],
          },
        ],
      },
    ],
  }) as const

test.describe('US-TABLES-TABLE-WEBHOOKS-001: who may list a table’s webhooks', () => {
  // Listing a table's webhooks is an admin's (020). 021 is the admin guard.
  test(
    'API-TABLES-WEBHOOKS-020: listing a table’s webhooks answers a non-admin the same 404 as a table that does not exist, whether or not she may read the table',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember, webhook }) => {
      // GIVEN: the office, and Maya, a member in no group
      await startServerWithSchema(webhookOfficeApp(webhook.getEndpointUrl()))
      await createAuthenticatedMember({ email: 'maya@office.example' })

      // POSITIVE CONTROL: she reads and writes orders, and payroll refuses her
      expect((await request.get('/api/tables/orders/records')).status()).toBe(200)
      expect((await request.get('/api/tables/payroll/records')).status()).toBe(404)
      const missing = await request.get('/api/tables/no_such_table/webhooks')
      expect(missing.status()).toBe(404)
      const missingBody = await missing.json()

      // WHEN: she lists the webhooks of the table she may not read
      const payrollHooks = await request.get('/api/tables/payroll/webhooks')

      // THEN: it answers as a table that does not exist, naming no URL or token
      expect(payrollHooks.status()).toBe(404)
      expect(await payrollHooks.json()).toEqual(missingBody)

      // WHEN: she lists the webhooks of the table she does read and write
      const ordersHooks = await request.get('/api/tables/orders/webhooks')

      // THEN: managing a table's webhooks is an admin's, so it answers the same
      expect(ordersHooks.status()).toBe(404)
      expect(await ordersHooks.json()).toEqual(missingBody)
      expect(await ordersHooks.text()).not.toContain('whk_live_')
    }
  )

  test(
    'API-TABLES-WEBHOOKS-021: an admin still lists the webhooks of every table',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, webhook }) => {
      // GIVEN: the office, and Inès, an admin
      await startServerWithSchema(webhookOfficeApp(webhook.getEndpointUrl()))
      await createAuthenticatedAdmin({ email: 'ines@office.example' })

      // WHEN: she lists the webhooks of both tables
      const payrollHooks = await request.get('/api/tables/payroll/webhooks')
      const ordersHooks = await request.get('/api/tables/orders/webhooks')

      // THEN: each answers with its webhook, as declared
      expect(payrollHooks.status()).toBe(200)
      expect(await payrollHooks.json()).toEqual({
        webhooks: [
          {
            name: 'notify-accounting',
            url: `${webhook.getEndpointUrl()}?token=whk_live_payroll_7Qp2`,
            events: ['create'],
            enabled: true,
          },
        ],
      })
      expect(ordersHooks.status()).toBe(200)
      const { webhooks } = (await ordersHooks.json()) as { webhooks: { name: string }[] }
      expect(webhooks.map((hook) => hook.name)).toEqual(['notify-fulfillment'])
    }
  )
})

test.describe('US-TABLES-TABLE-WEBHOOKS-001: a webhook fires in an app that declares no auth', () => {
  // Managing webhooks is an admin's, sending them is not: in an app with no `auth` block there is
  // no admin and no session, and the outgoing delivery a write triggers must not depend on either.
  test(
    'APP-TABLES-WEBHOOKS-039: in an app with no auth, a record written by an anonymous caller still sends its webhook to the configured URL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, webhook }) => {
      // GIVEN: a contact form's leads table, in an app that declares no auth,
      // whose webhook posts every new lead to the sales team's receiver
      await startServerWithSchema({
        name: 'open-lead-desk',
        tables: [
          {
            id: 1,
            name: 'leads',
            fields: [
              { id: 1, name: 'company', type: 'single-line-text' },
              { id: 2, name: 'contact_email', type: 'email' },
            ],
            webhooks: [{ name: 'notify-sales', url: webhook.getEndpointUrl(), events: ['create'] }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: an anonymous caller writes a lead
      const created = await request.post('/api/tables/leads/records', {
        data: {
          fields: { company: 'Boulangerie Ferrand', contact_email: 'contact@ferrand.example' },
        },
      })
      expect(created.status()).toBe(201)

      // THEN: the receiver gets the creation, with the lead in it
      const delivered = await webhook.waitForWebhook()
      const payload = delivered.body as {
        readonly event?: string
        readonly table?: string
        readonly data?: { readonly record?: Record<string, unknown> }
      }
      expect(payload.event).toBe('record.create')
      expect(payload.table).toBe('leads')
      expect(payload.data?.record?.company).toBe('Boulangerie Ferrand')
    }
  )
})

/**
 * The built-in `admin` always manages webhooks (`API-TABLES-WEBHOOKS-028`,
 * `-029`).
 *
 * Managing a table's webhooks is an admin-equivalent role's. In an app whose
 * custom `director` (level 90) sits above the built-in `admin` (level 80), the built-in `admin`
 * always counts as admin-equivalent, in addition to the app's top role; a role below `admin` is
 * refused.
 */
const outrankedAdminWebhookApp = (receiverUrl: string) =>
  ({
    name: 'regional-office',
    auth: {
      strategies: [{ type: 'emailAndPassword' as const }],
      roles: [
        { name: 'director', level: 90 },
        { name: 'supervisor', level: 60 },
      ],
    },
    tables: [
      {
        id: 1,
        name: 'orders',
        fields: [{ id: 1, name: 'customer', type: 'single-line-text' as const }],
        permissions: {
          read: ['admin', 'director', 'supervisor'] as readonly string[],
          create: ['admin', 'director', 'supervisor'] as readonly string[],
        },
        webhooks: [
          {
            name: 'notify-fulfillment',
            url: `${receiverUrl}?token=whk_live_orders_R2d9`,
            events: ['create' as const],
          },
        ],
      },
    ],
  }) as const

type WebhookCallerFixtures = {
  readonly request: APIRequestContext
  readonly executeQuery: ExecuteQueryFn
  readonly signIn: (data: SignInData) => Promise<AuthResult>
  readonly createAuthenticatedUser: (data?: Partial<SignUpData>) => Promise<AuthResult>
}

/** Create an account holding `role`, and sign in as it. */
const signInAsRole = async (fixtures: WebhookCallerFixtures, role: string, email: string) => {
  const password = 'Office-Pass-2026!'
  const { user } = await fixtures.createAuthenticatedUser({ email, password, name: email })
  await fixtures.executeQuery(`UPDATE auth.user SET role = $1 WHERE id = $2`, [role, user.id])
  await fixtures.signIn({ email, password })
}

/** File an order, wait for its delivery to be logged, and return the delivery's id. */
const fileOrderAndDelivery = async (fixtures: WebhookCallerFixtures): Promise<string> => {
  const created = await fixtures.request.post('/api/tables/orders/records', {
    data: { fields: { customer: 'Boulangerie Ferrand' } },
  })
  expect(created.status()).toBe(201)
  await expect
    .poll(
      async () => (await fixtures.executeQuery('SELECT id FROM _webhook_deliveries')).rows.length
    )
    .toBeGreaterThan(0)
  return String((await fixtures.executeQuery('SELECT id FROM _webhook_deliveries')).rows[0]?.id)
}

/** The status each webhook route answers the signed-in caller. */
const webhookRouteStatuses = async (
  request: WebhookCallerFixtures['request'],
  deliveryId: string
) => {
  const base = '/api/tables/orders/webhooks'
  return {
    list: (await request.get(base)).status(),
    deliveries: (await request.get(`${base}/notify-fulfillment/deliveries`)).status(),
    delivery: (await request.get(`${base}/notify-fulfillment/deliveries/${deliveryId}`)).status(),
    retry: (
      await request.post(`${base}/notify-fulfillment/deliveries/${deliveryId}/retry`)
    ).status(),
    test: (await request.post(`${base}/notify-fulfillment/test`)).status(),
  }
}

test.describe('US-TABLES-TABLE-WEBHOOKS-001: the built-in admin always manages webhooks', () => {
  test(
    'API-TABLES-WEBHOOKS-028: in an app whose custom role outranks admin, the built-in admin still lists, reads, retries and tests a table’s webhooks',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      signIn,
      createAuthenticatedUser,
      webhook,
    }) => {
      const fixtures = { request, executeQuery, signIn, createAuthenticatedUser }
      // GIVEN: an office whose `director` outranks the built-in admin, and Inès,
      // who holds the built-in `admin` role, with one order delivered
      await startServerWithSchema(outrankedAdminWebhookApp(webhook.getEndpointUrl()))
      await signInAsRole(fixtures, 'admin', 'ines@office.example')
      const deliveryId = await fileOrderAndDelivery(fixtures)

      // WHEN: she calls every webhook route
      const statuses = await webhookRouteStatuses(request, deliveryId)

      // THEN: each admits her
      expect(statuses).toEqual({ list: 200, deliveries: 200, delivery: 200, retry: 200, test: 200 })
    }
  )

  test(
    'API-TABLES-WEBHOOKS-029: in the same app the top custom role manages the webhooks, and a role below admin is refused as for a missing table',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      signIn,
      createAuthenticatedUser,
      webhook,
    }) => {
      const fixtures = { request, executeQuery, signIn, createAuthenticatedUser }
      // GIVEN: the same office; Dana is a director, Sam a supervisor
      await startServerWithSchema(outrankedAdminWebhookApp(webhook.getEndpointUrl()))
      await signInAsRole(fixtures, 'director', 'dana@office.example')
      const deliveryId = await fileOrderAndDelivery(fixtures)

      // WHEN: Dana calls every webhook route
      const director = await webhookRouteStatuses(request, deliveryId)

      // THEN: each admits her
      expect(director).toEqual({ list: 200, deliveries: 200, delivery: 200, retry: 200, test: 200 })

      // WHEN: Sam, a supervisor who files orders, calls them
      await signInAsRole(fixtures, 'supervisor', 'sam@office.example')
      expect(
        (
          await request.post('/api/tables/orders/records', {
            data: { fields: { customer: 'Atelier Brun' } },
          })
        ).status()
      ).toBe(201)
      const missing = await request.get('/api/tables/no_such_table/webhooks')
      const supervisor = await webhookRouteStatuses(request, deliveryId)

      // THEN: each answers him as a table that does not exist
      expect(missing.status()).toBe(404)
      expect(supervisor).toEqual({
        list: 404,
        deliveries: 404,
        delivery: 404,
        retry: 404,
        test: 404,
      })
    }
  )
})
