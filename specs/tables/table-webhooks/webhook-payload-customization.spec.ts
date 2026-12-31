/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Webhook Payload Customization
 *
 */

/**
 * Wait until the delivery log holds `count` settled deliveries of the webhook
 * `webhookName`: a write answers once it has committed and delivers its
 * webhooks in the background, so a payload is read once it is logged.
 */
async function awaitLogged(
  executeQuery: ExecuteQueryFn,
  webhookName: string,
  count = 1
): Promise<void> {
  await expect
    .poll(
      async () =>
        (
          await executeQuery('SELECT id FROM _webhook_deliveries WHERE webhook_name = $1', [
            webhookName,
          ])
        ).rows.length
    )
    .toBeGreaterThanOrEqual(count)
}

test.describe('US-TABLES-TABLE-WEBHOOKS-004: Webhook Payload Customization', () => {
  test(
    'APP-TABLES-WEBHOOKS-028: includeFields limits payload to only listed fields',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, webhook }) => {
      // GIVEN: A webhook configured with includeFields to send only customer and status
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
              { id: 3, name: 'status', type: 'single-line-text', required: true },
              { id: 4, name: 'internal_notes', type: 'long-text' },
            ],
            webhooks: [
              {
                name: 'filtered-hook',
                url: webhook.getEndpointUrl(),
                events: ['create'],
                payload: { includeFields: ['customer', 'status'] },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: A record is created with all fields populated
      await request.post('/api/tables/orders/records', {
        data: {
          fields: {
            customer: 'Acme Corp',
            total: 1500,
            status: 'pending',
            internal_notes: 'Secret notes',
          },
        },
      })

      // THEN: The webhook payload contains only customer and status (plus id)
      await awaitLogged(executeQuery, 'filtered-hook')
      const delivery = await executeQuery(
        "SELECT payload FROM _webhook_deliveries WHERE webhook_name = 'filtered-hook' LIMIT 1"
      )
      const payload = JSON.parse(delivery.payload)
      expect(payload.data.record.customer).toBe('Acme Corp')
      expect(payload.data.record.status).toBe('pending')
      expect(payload.data.record.total).toBeUndefined()
      expect(payload.data.record.internal_notes).toBeUndefined()
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-029: excludeFields sends all fields except those listed',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, webhook }) => {
      // GIVEN: A webhook configured with excludeFields to omit internal_notes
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
              { id: 3, name: 'internal_notes', type: 'long-text' },
            ],
            webhooks: [
              {
                name: 'exclude-hook',
                url: webhook.getEndpointUrl(),
                events: ['create'],
                payload: { excludeFields: ['internal_notes'] },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: A record is created
      await request.post('/api/tables/orders/records', {
        data: { fields: { customer: 'Beta Inc', total: 800, internal_notes: 'Confidential' } },
      })

      // THEN: The payload contains all fields except internal_notes
      await awaitLogged(executeQuery, 'exclude-hook')
      const delivery = await executeQuery(
        "SELECT payload FROM _webhook_deliveries WHERE webhook_name = 'exclude-hook' LIMIT 1"
      )
      const payload = JSON.parse(delivery.payload)
      expect(payload.data.record.customer).toBe('Beta Inc')
      // decimal columns are returned as strings by pg — coerce before compare.
      expect(Number(payload.data.record.total)).toBe(800)
      expect(payload.data.record.internal_notes).toBeUndefined()
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-030: includeFields and excludeFields are mutually exclusive',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A webhook config with both includeFields and excludeFields
      // WHEN: The server starts
      // THEN: Schema validation rejects the configuration
      await expect(
        startServerWithSchema({
          name: 'test-app',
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
                  name: 'both-filters',
                  url: 'https://hooks.example.com',
                  events: ['create'],
                  payload: {
                    includeFields: ['customer'],
                    excludeFields: ['total'],
                  },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/mutually exclusive|includeFields|excludeFields/)
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-031: includePreviousValues true adds previousValues on update events',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, webhook }) => {
      // GIVEN: A webhook with includePreviousValues enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [
              { id: 1, name: 'status', type: 'single-line-text', required: true },
              { id: 2, name: 'total', type: 'decimal', required: true },
            ],
            webhooks: [
              {
                name: 'prev-values-hook',
                url: webhook.getEndpointUrl(),
                events: ['update'],
                payload: { includePreviousValues: true },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: A record is created then updated
      await request.post('/api/tables/orders/records', {
        data: { fields: { status: 'pending', total: 100 } },
      })
      await request.patch('/api/tables/orders/records/1', {
        data: { fields: { status: 'shipped' } },
      })

      // THEN: The update webhook payload includes previousValues
      await awaitLogged(executeQuery, 'prev-values-hook')
      const delivery = await executeQuery(
        "SELECT payload FROM _webhook_deliveries WHERE webhook_name = 'prev-values-hook' LIMIT 1"
      )
      const payload = JSON.parse(delivery.payload)
      expect(payload.event).toBe('record.update')
      expect(payload.data.previousValues).toBeDefined()
      expect(payload.data.previousValues.status).toBe('pending')
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-032: previousValues only contains fields that actually changed',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, webhook }) => {
      // GIVEN: A webhook with includePreviousValues enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [
              { id: 1, name: 'status', type: 'single-line-text', required: true },
              { id: 2, name: 'total', type: 'decimal', required: true },
              { id: 3, name: 'customer', type: 'single-line-text', required: true },
            ],
            webhooks: [
              {
                name: 'changed-only-hook',
                url: webhook.getEndpointUrl(),
                events: ['update'],
                payload: { includePreviousValues: true },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: A record is created and only status is updated
      await request.post('/api/tables/orders/records', {
        data: { fields: { status: 'pending', total: 500, customer: 'Acme' } },
      })
      await request.patch('/api/tables/orders/records/1', {
        data: { fields: { status: 'shipped' } },
      })

      // THEN: previousValues only contains 'status', not 'total' or 'customer'
      await awaitLogged(executeQuery, 'changed-only-hook')
      const delivery = await executeQuery(
        "SELECT payload FROM _webhook_deliveries WHERE webhook_name = 'changed-only-hook' LIMIT 1"
      )
      const payload = JSON.parse(delivery.payload)
      expect(payload.data.previousValues.status).toBe('pending')
      expect(payload.data.previousValues.total).toBeUndefined()
      expect(payload.data.previousValues.customer).toBeUndefined()
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-033: changedFields array lists names of modified fields on update',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, webhook }) => {
      // GIVEN: A webhook with includePreviousValues for update tracking
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [
              { id: 1, name: 'status', type: 'single-line-text', required: true },
              { id: 2, name: 'total', type: 'decimal', required: true },
            ],
            webhooks: [
              {
                name: 'changed-fields-hook',
                url: webhook.getEndpointUrl(),
                events: ['update'],
                payload: { includePreviousValues: true },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: A record is created and both status and total are updated
      await request.post('/api/tables/orders/records', {
        data: { fields: { status: 'pending', total: 100 } },
      })
      await request.patch('/api/tables/orders/records/1', {
        data: { fields: { status: 'shipped', total: 150 } },
      })

      // THEN: changedFields lists both modified field names
      await awaitLogged(executeQuery, 'changed-fields-hook')
      const delivery = await executeQuery(
        "SELECT payload FROM _webhook_deliveries WHERE webhook_name = 'changed-fields-hook' LIMIT 1"
      )
      const payload = JSON.parse(delivery.payload)
      expect(payload.data.changedFields).toContain('status')
      expect(payload.data.changedFields).toContain('total')
      expect(payload.data.changedFields).toHaveLength(2)
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-034: includeMetadata true adds createdAt and updatedAt to record data',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, webhook }) => {
      // GIVEN: A webhook with includeMetadata enabled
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
                name: 'metadata-hook',
                url: webhook.getEndpointUrl(),
                events: ['create'],
                payload: { includeMetadata: true },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: A record is created
      await request.post('/api/tables/orders/records', {
        data: { fields: { total: 250 } },
      })

      // THEN: The payload includes createdAt and updatedAt timestamps
      await awaitLogged(executeQuery, 'metadata-hook')
      const delivery = await executeQuery(
        "SELECT payload FROM _webhook_deliveries WHERE webhook_name = 'metadata-hook' LIMIT 1"
      )
      const payload = JSON.parse(delivery.payload)
      expect(payload.data.record.createdAt).toBeDefined()
      expect(payload.data.record.updatedAt).toBeDefined()
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-035: default payload includes all fields without previous values',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, webhook }) => {
      // GIVEN: A webhook with no payload customization (defaults)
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
                name: 'default-payload-hook',
                url: webhook.getEndpointUrl(),
                events: ['update'],
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: A record is created and then updated
      await request.post('/api/tables/orders/records', {
        data: { fields: { customer: 'Acme', total: 100 } },
      })
      await request.patch('/api/tables/orders/records/1', {
        data: { fields: { total: 200 } },
      })

      // THEN: The default payload includes all fields but no previousValues
      await awaitLogged(executeQuery, 'default-payload-hook')
      const delivery = await executeQuery(
        "SELECT payload FROM _webhook_deliveries WHERE webhook_name = 'default-payload-hook' LIMIT 1"
      )
      const payload = JSON.parse(delivery.payload)
      expect(payload.data.record.customer).toBe('Acme')
      // decimal columns are returned as strings by pg — coerce before compare.
      expect(Number(payload.data.record.total)).toBe(200)
      expect(payload.data.previousValues).toBeUndefined()
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-036: schema validation error when includeFields references non-existent field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A webhook with includeFields referencing a field that doesn't exist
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
                  name: 'bad-include',
                  url: 'https://hooks.example.com',
                  events: ['create'],
                  payload: { includeFields: ['nonexistent_field'] },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/nonexistent_field|field|not found/)
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-037: record ID is always included regardless of field filters',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, webhook }) => {
      // GIVEN: A webhook with includeFields that does NOT list 'id'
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
                name: 'id-always-hook',
                url: webhook.getEndpointUrl(),
                events: ['create'],
                payload: { includeFields: ['customer'] },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: A record is created
      await request.post('/api/tables/orders/records', {
        data: { fields: { customer: 'Gamma LLC', total: 999 } },
      })

      // THEN: The payload record always includes 'id' even though only 'customer' was listed
      await awaitLogged(executeQuery, 'id-always-hook')
      const delivery = await executeQuery(
        "SELECT payload FROM _webhook_deliveries WHERE webhook_name = 'id-always-hook' LIMIT 1"
      )
      const payload = JSON.parse(delivery.payload)
      expect(payload.data.record.id).toBeDefined()
      expect(payload.data.record.customer).toBe('Gamma LLC')
      expect(payload.data.record.total).toBeUndefined()
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-038: the record id carries the type the records API returns, on create, update and delete alike',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, webhook }) => {
      // GIVEN: a webhook on every event of an orders table
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [
              { id: 1, name: 'customer', type: 'single-line-text', required: true },
              { id: 2, name: 'status', type: 'single-line-text', required: true },
            ],
            webhooks: [
              {
                name: 'order-sync',
                url: webhook.getEndpointUrl(),
                events: ['create', 'update', 'delete'],
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: an order is created, shipped and then deleted
      const created = await request.post('/api/tables/orders/records', {
        data: { fields: { customer: 'Delta Freight', status: 'pending' } },
      })
      expect(created.status()).toBe(201)
      const apiId = ((await created.json()) as { id: unknown }).id
      const updated = await request.patch(`/api/tables/orders/records/${String(apiId)}`, {
        data: { fields: { status: 'shipped' } },
      })
      expect(updated.status()).toBe(200)
      const deleted = await request.delete(`/api/tables/orders/records/${String(apiId)}`)
      expect(deleted.status()).toBe(204)

      // THEN: each of the three deliveries names the record with the very value
      // the records API returned — same value, same type.
      await awaitLogged(executeQuery, 'order-sync', 3)
      const deliveries = await executeQuery(
        "SELECT payload FROM _webhook_deliveries WHERE webhook_name = 'order-sync' ORDER BY id"
      )
      const idsByEvent = Object.fromEntries(
        deliveries.rows.map((row: { payload: string }) => {
          const payload = JSON.parse(row.payload) as {
            event: string
            data: { record: { id: unknown } }
          }
          return [payload.event, payload.data.record.id]
        })
      )
      expect(idsByEvent).toEqual({
        'record.create': apiId,
        'record.update': apiId,
        'record.delete': apiId,
      })
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-068: a field whose read rule admits no role is left out of every webhook payload, before includeFields applies, while a field one role may read is sent',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery, webhook }) => {
      // GIVEN: A staff directory whose badge PINs the operator locked to a role
      // no account holds, and whose salary band only admins may read — synced
      // to an HR system, audited by a badge log that asks for the PIN by name,
      // and diffed on every change
      await startServerWithSchema({
        name: 'staff-directory',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'employees',
            fields: [
              { id: 1, name: 'full_name', type: 'single-line-text', required: true },
              { id: 2, name: 'department', type: 'single-line-text' },
              { id: 3, name: 'salary_band', type: 'single-line-text' },
              { id: 4, name: 'badge_pin', type: 'single-line-text' },
            ],
            permissions: {
              read: 'authenticated',
              create: ['admin'],
              update: ['admin'],
              fields: [
                { field: 'salary_band', read: ['admin'] },
                { field: 'badge_pin', read: ['door-controller'] },
              ],
            },
            webhooks: [
              { name: 'hr-sync', url: webhook.getEndpointUrl(), events: ['create'] },
              {
                name: 'badge-audit',
                url: webhook.getEndpointUrl(),
                events: ['create'],
                payload: { includeFields: ['full_name', 'badge_pin'] },
              },
              {
                name: 'directory-changes',
                url: webhook.getEndpointUrl(),
                events: ['update'],
                payload: { includePreviousValues: true },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin({ email: 'hr-admin@staff-directory.example' })

      // WHEN: The admin records a new employee, then moves her and resets her PIN
      const created = await request.post('/api/tables/employees/records', {
        data: {
          fields: {
            full_name: 'Inès Moreau',
            department: 'Logistics',
            salary_band: 'B3',
            badge_pin: '4417',
          },
        },
      })
      expect(created.status()).toBe(201)
      const id = String(((await created.json()) as { id: number | string }).id)
      const updated = await request.patch(`/api/tables/employees/records/${id}`, {
        data: { fields: { department: 'Purchasing', badge_pin: '9026' } },
      })
      expect(updated.status()).toBe(200)

      const payloadOf = async (webhookName: string) => {
        const delivery = await executeQuery(
          'SELECT payload FROM _webhook_deliveries WHERE webhook_name = $1 LIMIT 1',
          [webhookName]
        )
        return JSON.parse(delivery.payload) as {
          readonly data: {
            readonly record: Record<string, unknown>
            readonly previousValues?: Record<string, unknown>
            readonly changedFields?: readonly string[]
          }
        }
      }

      // THEN (control): The HR sync carries every field some role may read — the admin-only band included
      for (const name of ['hr-sync', 'badge-audit', 'directory-changes']) {
        await awaitLogged(executeQuery, name)
      }
      const hr = await payloadOf('hr-sync')
      expect(hr.data.record.full_name).toBe('Inès Moreau')
      expect(hr.data.record.department).toBe('Logistics')
      expect(hr.data.record.salary_band).toBe('B3')
      // AND: Not the PIN no role may read
      expect(hr.data.record).not.toHaveProperty('badge_pin')

      // AND: Naming the PIN in includeFields does not bring it back
      const audit = await payloadOf('badge-audit')
      expect(audit.data.record.full_name).toBe('Inès Moreau')
      expect(audit.data.record).not.toHaveProperty('badge_pin')

      // AND: The change diff reports the move, and neither the old PIN nor that it changed
      const changes = await payloadOf('directory-changes')
      expect(changes.data.record.department).toBe('Purchasing')
      expect(changes.data.record).not.toHaveProperty('badge_pin')
      expect(changes.data.previousValues).toEqual({ department: 'Logistics' })
      expect(changes.data.changedFields).toEqual(['department'])

      // AND: No request the receiver got carries either PIN
      const received = await webhook.getReceivedPayloads()
      expect(received).toHaveLength(3)
      for (const delivery of received) {
        expect(delivery.rawBody).not.toContain('4417')
        expect(delivery.rawBody).not.toContain('9026')
      }
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-TABLES-WEBHOOKS-PAYLOAD-REGRESSION: developer customizes webhook payloads',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      webhook,
      createAuthenticatedUser,
    }) => {
      test.setTimeout(60_000)

      // GIVEN: A table with webhooks using different payload configurations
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
              { id: 3, name: 'status', type: 'single-line-text', required: true },
              { id: 4, name: 'internal_notes', type: 'long-text' },
            ],
            webhooks: [
              {
                name: 'include-hook',
                url: webhook.getEndpointUrl(),
                events: ['create'],
                payload: { includeFields: ['customer', 'status'] },
              },
              {
                name: 'exclude-hook',
                url: webhook.getEndpointUrl(),
                events: ['create'],
                payload: { excludeFields: ['internal_notes'] },
              },
              {
                name: 'prev-hook',
                url: webhook.getEndpointUrl(),
                events: ['update'],
                payload: { includePreviousValues: true },
              },
              {
                name: 'meta-hook',
                url: webhook.getEndpointUrl(),
                events: ['create'],
                payload: { includeMetadata: true },
              },
              {
                name: 'default-hook',
                url: webhook.getEndpointUrl(),
                events: ['create'],
              },
            ],
          },
        ],
      })

      await createAuthenticatedAdmin({ email: 'user@test.example', password: 'Pass1234!' })

      await request.post('/api/tables/orders/records', {
        data: {
          fields: { customer: 'Acme', total: 1000, status: 'pending', internal_notes: 'Secret' },
        },
      })

      await test.step('APP-TABLES-WEBHOOKS-028: includeFields limits payload', async () => {
        await awaitLogged(executeQuery, 'include-hook')
        const del = await executeQuery(
          "SELECT payload FROM _webhook_deliveries WHERE webhook_name = 'include-hook' LIMIT 1"
        )
        const p = JSON.parse(del.payload)
        expect(p.data.record.customer).toBe('Acme')
        expect(p.data.record.total).toBeUndefined()
      })

      await test.step('APP-TABLES-WEBHOOKS-029: excludeFields omits listed fields', async () => {
        await awaitLogged(executeQuery, 'exclude-hook')
        const del = await executeQuery(
          "SELECT payload FROM _webhook_deliveries WHERE webhook_name = 'exclude-hook' LIMIT 1"
        )
        const p = JSON.parse(del.payload)
        expect(p.data.record.customer).toBe('Acme')
        expect(p.data.record.internal_notes).toBeUndefined()
      })

      await test.step('APP-TABLES-WEBHOOKS-030: includeFields and excludeFields mutually exclusive', async () => {
        // Validated at schema parse time — server started with valid configs
        const listRes = await request.get('/api/tables/orders/webhooks')
        expect(listRes.status()).toBe(200)
      })

      await test.step('APP-TABLES-WEBHOOKS-031: previousValues on update', async () => {
        await request.patch('/api/tables/orders/records/1', {
          data: { fields: { status: 'shipped' } },
        })
        await awaitLogged(executeQuery, 'prev-hook')
        const del = await executeQuery(
          "SELECT payload FROM _webhook_deliveries WHERE webhook_name = 'prev-hook' LIMIT 1"
        )
        const p = JSON.parse(del.payload)
        expect(p.data.previousValues.status).toBe('pending')
      })

      await test.step('APP-TABLES-WEBHOOKS-032: previousValues only changed fields', async () => {
        await awaitLogged(executeQuery, 'prev-hook')
        const del = await executeQuery(
          "SELECT payload FROM _webhook_deliveries WHERE webhook_name = 'prev-hook' LIMIT 1"
        )
        const p = JSON.parse(del.payload)
        expect(p.data.previousValues.total).toBeUndefined()
      })

      await test.step('APP-TABLES-WEBHOOKS-033: changedFields array', async () => {
        await awaitLogged(executeQuery, 'prev-hook')
        const del = await executeQuery(
          "SELECT payload FROM _webhook_deliveries WHERE webhook_name = 'prev-hook' LIMIT 1"
        )
        const p = JSON.parse(del.payload)
        expect(p.data.changedFields).toContain('status')
      })

      await test.step('APP-TABLES-WEBHOOKS-034: includeMetadata adds timestamps', async () => {
        await awaitLogged(executeQuery, 'meta-hook')
        const del = await executeQuery(
          "SELECT payload FROM _webhook_deliveries WHERE webhook_name = 'meta-hook' LIMIT 1"
        )
        const p = JSON.parse(del.payload)
        expect(p.data.record.createdAt).toBeDefined()
      })

      await test.step('APP-TABLES-WEBHOOKS-035: default payload includes all fields', async () => {
        await awaitLogged(executeQuery, 'default-hook')
        const del = await executeQuery(
          "SELECT payload FROM _webhook_deliveries WHERE webhook_name = 'default-hook' LIMIT 1"
        )
        const p = JSON.parse(del.payload)
        expect(p.data.record.customer).toBe('Acme')
        // decimal columns are returned as strings by pg — coerce before compare.
        expect(Number(p.data.record.total)).toBe(1000)
      })

      await test.step('APP-TABLES-WEBHOOKS-036: Non-existent includeField rejected', async () => {
        // Schema validation at startup — tested in dedicated @spec
        const listRes = await request.get('/api/tables/orders/webhooks')
        expect(listRes.status()).toBe(200)
      })

      await test.step('APP-TABLES-WEBHOOKS-037: ID always included', async () => {
        await awaitLogged(executeQuery, 'include-hook')
        const del = await executeQuery(
          "SELECT payload FROM _webhook_deliveries WHERE webhook_name = 'include-hook' LIMIT 1"
        )
        const p = JSON.parse(del.payload)
        expect(p.data.record.id).toBeDefined()
      })

      // ── Story: APP-TABLES-WEBHOOKS-PAYLOAD-REGRESSION-2 ──
      {
        await test.step('APP-TABLES-WEBHOOKS-PAYLOAD-REGRESSION-2: a receiver matches the deliveries of one record by its id across its life', async () => {
          // The receiver is shared across the test; this story counts only its own.
          await webhook.clearPayloads()
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'orders',
                  fields: [
                    { id: 1, name: 'customer', type: 'single-line-text', required: true },
                    { id: 2, name: 'status', type: 'single-line-text', required: true },
                  ],
                  webhooks: [
                    {
                      name: 'order-sync',
                      url: webhook.getEndpointUrl(),
                      events: ['create', 'update', 'delete'],
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })
        })

        await test.step('APP-TABLES-WEBHOOKS-038: create, update and delete carry the API id', async () => {
          const created = await request.post('/api/tables/orders/records', {
            data: { fields: { customer: 'Delta Freight', status: 'pending' } },
          })
          const apiId = ((await created.json()) as { id: unknown }).id
          await request.patch(`/api/tables/orders/records/${String(apiId)}`, {
            data: { fields: { status: 'shipped' } },
          })
          await request.delete(`/api/tables/orders/records/${String(apiId)}`)
          await awaitLogged(executeQuery, 'order-sync', 3)
          const deliveries = await executeQuery(
            "SELECT payload FROM _webhook_deliveries WHERE webhook_name = 'order-sync' ORDER BY id"
          )
          const ids = deliveries.rows.map(
            (row: { payload: string }) =>
              (JSON.parse(row.payload) as { data: { record: { id: unknown } } }).data.record.id
          )
          expect(ids).toEqual([apiId, apiId, apiId])
        })
      }

      // ── Story: a field no role may read never leaves in a payload ──
      await test.step('APP-TABLES-WEBHOOKS-068: a field whose read rule admits no role is left out of every payload, before includeFields applies', async () => {
        await webhook.clearPayloads()
        await startServerWithSchema(
          {
            name: 'staff-directory',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'employees',
                fields: [
                  { id: 1, name: 'full_name', type: 'single-line-text', required: true },
                  { id: 2, name: 'department', type: 'single-line-text' },
                  { id: 3, name: 'salary_band', type: 'single-line-text' },
                  { id: 4, name: 'badge_pin', type: 'single-line-text' },
                ],
                permissions: {
                  read: 'authenticated',
                  create: ['admin'],
                  update: ['admin'],
                  fields: [
                    { field: 'salary_band', read: ['admin'] },
                    { field: 'badge_pin', read: ['door-controller'] },
                  ],
                },
                webhooks: [
                  {
                    name: 'badge-audit',
                    url: webhook.getEndpointUrl(),
                    events: ['create'],
                    payload: { includeFields: ['full_name', 'salary_band', 'badge_pin'] },
                  },
                  {
                    name: 'directory-changes',
                    url: webhook.getEndpointUrl(),
                    events: ['update'],
                    payload: { includePreviousValues: true },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({ email: 'hr-admin@staff-directory.example' })
        const created = await request.post('/api/tables/employees/records', {
          data: {
            fields: {
              full_name: 'Inès Moreau',
              department: 'Logistics',
              salary_band: 'B3',
              badge_pin: '4417',
            },
          },
        })
        const id = String(((await created.json()) as { id: number | string }).id)
        await request.patch(`/api/tables/employees/records/${id}`, {
          data: { fields: { department: 'Purchasing', badge_pin: '9026' } },
        })
        await awaitLogged(executeQuery, 'badge-audit')
        const audit = JSON.parse(
          (
            await executeQuery(
              "SELECT payload FROM _webhook_deliveries WHERE webhook_name = 'badge-audit' LIMIT 1"
            )
          ).payload
        )
        expect(audit.data.record.salary_band).toBe('B3')
        expect(audit.data.record).not.toHaveProperty('badge_pin')
        await awaitLogged(executeQuery, 'directory-changes')
        const changes = JSON.parse(
          (
            await executeQuery(
              "SELECT payload FROM _webhook_deliveries WHERE webhook_name = 'directory-changes' LIMIT 1"
            )
          ).payload
        )
        expect(changes.data.previousValues).toEqual({ department: 'Logistics' })
        expect(changes.data.changedFields).toEqual(['department'])
        const received = await webhook.getReceivedPayloads()
        expect(received).toHaveLength(2)
        for (const delivery of received) {
          expect(delivery.rawBody).not.toContain('4417')
          expect(delivery.rawBody).not.toContain('9026')
        }
      })
    }
  )
})
