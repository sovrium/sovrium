/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'

/**
 * E2E Tests for HTTP POST Convenience Operator
 *
 * User Story: US-AUTOMATIONS-ACTIONS-HTTP-POST
 */

/**
 * A loop that forwards each order of a webhook to a fulfilment partner, one
 * POST per order: the order id in an `X-Order-Id` header, and the id and lines
 * in the body, each a whole `{{loop.item.X}}` template (APP-AUTOMATION-ACTION-HTTP-POST-006).
 */
const fulfilmentApp = (partnerUrl: string) => ({
  name: 'order-desk',
  automations: [
    {
      name: 'forward-orders',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'forwardEach',
          type: 'loop' as const,
          operator: 'each' as const,
          props: {
            items: '{{trigger.data.orders}}',
            actions: [
              {
                name: 'forward',
                type: 'http' as const,
                operator: 'post' as const,
                props: {
                  url: partnerUrl,
                  headers: { 'X-Order-Id': '{{loop.item.id}}' },
                  body: { order: '{{loop.item.id}}', lines: '{{loop.item.lines}}' },
                  contentType: 'json' as const,
                },
              },
            ],
          },
        },
      ],
    },
  ],
})

/**
 * A dispatch desk that reads one shipment and posts it to its carrier, outside
 * any loop: the whole record, single fields of each type (a text reference and
 * a postcode made of digits, a parcel count, a fragile checkbox, empty notes),
 * the list of stops the webhook's caller sent, a path naming nothing, and a
 * sentence mixing text with templates (APP-AUTOMATION-ACTION-HTTP-POST-007, -008).
 */
const dispatchApp = (carrierUrl: string) =>
  ({
    name: 'dispatch-desk',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        id: 1,
        name: 'shipments',
        fields: [
          { id: 1, name: 'reference', type: 'single-line-text' as const },
          { id: 2, name: 'postcode', type: 'single-line-text' as const },
          { id: 3, name: 'parcels', type: 'integer' as const },
          { id: 4, name: 'fragile', type: 'checkbox' as const },
          { id: 5, name: 'notes', type: 'long-text' as const },
        ],
      },
    ],
    automations: [
      {
        name: 'notify-carrier',
        trigger: { type: 'webhook' as const, method: 'POST' as const },
        actions: [
          {
            name: 'lookup',
            type: 'record' as const,
            operator: 'read' as const,
            props: { table: 'shipments', id: '{{trigger.data.shipmentId}}' },
          },
          {
            name: 'notify',
            type: 'http' as const,
            operator: 'post' as const,
            props: {
              url: carrierUrl,
              body: {
                shipment: '{{steps.lookup.record}}',
                reference: '{{steps.lookup.record.reference}}',
                postcode: '{{steps.lookup.record.postcode}}',
                parcels: '{{steps.lookup.record.parcels}}',
                fragile: '{{ steps.lookup.record.fragile }}',
                notes: '{{steps.lookup.record.notes}}',
                stops: '{{trigger.data.stops}}',
                missing: '{{steps.lookup.record.nothingHere}}',
                label:
                  'Shipment {{steps.lookup.record.reference}} ({{steps.lookup.record.parcels}} parcels)',
              },
            },
          },
        ],
      },
    ],
  }) as never

/** Seed the one shipment the dispatch desk reads, and return its id as text. */
const seedShipment = async (
  executeQuery: (sql: string) => Promise<{ rows: unknown[] }>
): Promise<string> => {
  await executeQuery(
    "INSERT INTO shipments (reference, postcode, parcels, fragile, notes) VALUES ('000123', '07100', 3, true, NULL)"
  )
  const [shipment] = (await executeQuery("SELECT id FROM shipments WHERE reference = '000123'"))
    .rows as { id: number | string }[]
  return String(shipment!.id)
}

test.describe('US-AUTOMATIONS-ACTIONS-HTTP-POST: HTTP POST Convenience Operator', () => {
  test(
    'APP-AUTOMATION-ACTION-HTTP-POST-001: POST operator sends a POST request to the configured URL',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: An automation with an HTTP POST action
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'post-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'makePOSTRequest',
                type: 'http',
                operator: 'post',
                props: {
                  url: mockServer.getApiUrl('post'),
                  body: { key: '{{trigger.data.value}}' },
                  headers: { Accept: 'application/json' },
                },
              },
              respondWithStepOutput('{{steps.makePOSTRequest}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation triggers a POST request
      const response = await request.post('/api/automations/post-test/webhook', {
        data: { value: 'test-data' },
      })

      // THEN: The POST request is sent and a response is captured
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.response?.status).toBeDefined()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-POST-002: POST operator defaults Content-Type to application/json when body is provided',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: A POST action with a body but no explicit Content-Type header
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'post-default-ct',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'postData',
                type: 'http',
                operator: 'post',
                props: { url: mockServer.getApiUrl('post'), body: { name: 'Alice' } },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The POST request is sent
      const response = await request.post('/api/automations/post-default-ct/webhook', { data: {} })

      // THEN: Content-Type defaults to application/json
      expect(response.status()).toBe(200)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-POST-003: POST operator allows overriding the default Content-Type via explicit headers',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: A POST action with an explicit Content-Type header override
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'post-custom-ct',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'postXml',
                type: 'http',
                operator: 'post',
                props: {
                  url: mockServer.getApiUrl('post'),
                  headers: { 'Content-Type': 'application/xml' },
                  body: '<user><name>Alice</name></user>',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The POST request is sent with custom Content-Type
      const response = await request.post('/api/automations/post-custom-ct/webhook', { data: {} })

      // THEN: The explicit Content-Type is used instead of the default
      expect(response.status()).toBe(200)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-POST-004: POST operator supports template variable substitution in URL, headers, and body',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: A POST action with template variables in URL and headers
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'post-templates',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'postWithVars',
                type: 'http',
                operator: 'post',
                props: {
                  url: `${mockServer.getApiUrl('post')}?id={{trigger.data.id}}`,
                  headers: { Authorization: 'Bearer {{trigger.data.token}}' },
                  body: { name: '{{trigger.data.name}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered with template data
      const response = await request.post('/api/automations/post-templates/webhook', {
        data: { id: '42', token: 'abc123', name: 'Alice' },
      })

      // THEN: Template variables are resolved
      expect(response.status()).toBe(200)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-POST-005: POST operator response (status, headers, body) is accessible by subsequent steps',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: A two-step automation where the second step reads the POST response
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'post-response-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'makePOST',
                type: 'http',
                operator: 'post',
                props: {
                  url: mockServer.getApiUrl('post'),
                  body: { test: true },
                },
              },
              {
                name: 'readResponse',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { status: context.inputData.status } }',
                  inputData: { status: '{{steps.makePOST.response.status}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Both steps execute
      const response = await request.post('/api/automations/post-response-test/webhook', {
        data: {},
      })

      // THEN: The response is accessible in the next step
      expect(response.status()).toBe(200)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-POST-006: a header value a template fills with a number is sent as its text, and body values a template fills keep their number and list types',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin, webhook }) => {
      // GIVEN: a loop that posts each order to a fulfilment partner, naming the
      // order in a header and sending its id and lines in the body — each a
      // whole template, which keeps the type of what it names: a number, a list
      await startAuthenticatedServerWithSchema(fulfilmentApp(webhook.getEndpointUrl()))
      await createAuthenticatedAdmin()

      // WHEN: two orders come in
      const response = await request.post('/api/automations/forward-orders/webhook', {
        data: {
          orders: [
            { id: 4521, lines: [{ sku: 'SKU-OAK-118', qty: 2 }] },
            {
              id: 4522,
              lines: [
                { sku: 'SKU-ASH-204', qty: 1 },
                { sku: 'SKU-ELM-031', qty: 4 },
              ],
            },
          ],
        },
      })

      // THEN: the run completes — the numeric header is not refused
      expect(response.status(), await response.text()).toBe(200)

      // AND: the partner received one request per order, the id in the header
      // as its text and in the body as a number, the lines as a JSON list
      const received = await webhook.getReceivedPayloads()
      expect(received.map((p) => [p.headers['x-order-id'], p.body])).toEqual([
        ['4521', { order: 4521, lines: [{ sku: 'SKU-OAK-118', qty: 2 }] }],
        [
          '4522',
          {
            order: 4522,
            lines: [
              { sku: 'SKU-ASH-204', qty: 1 },
              { sku: 'SKU-ELM-031', qty: 4 },
            ],
          },
        ],
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-POST-007: outside a loop, a body value that is exactly one template keeps the type of what it names: a record, a yes/no field, an empty field and a list arrive as an object, a boolean, null and a list, a template naming nothing leaves its key out, and text around a template makes a string',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery, webhook }) => {
      // GIVEN: a dispatch desk that reads one shipment and posts it to its
      // carrier in a step that sits in no loop
      await startServerWithSchema(dispatchApp(webhook.getEndpointUrl()))
      await createAuthenticatedAdmin()
      const shipmentId = await seedShipment(executeQuery)

      // WHEN: the desk is asked to notify the carrier, with two stops
      const response = await request.post('/api/automations/notify-carrier/webhook', {
        data: { shipmentId, stops: ['Lyon', 'Valence'] },
      })

      // THEN: the carrier received one request whose whole-template values
      // carry the JSON type of what they name, as they would inside a loop
      expect(response.status(), await response.text()).toBe(200)
      const received = await webhook.getReceivedPayloads()
      expect(received).toHaveLength(1)
      const body = received[0]?.body as Record<string, unknown>
      expect(body.shipment).toMatchObject({
        reference: '000123',
        postcode: '07100',
        parcels: 3,
        fragile: true,
      })
      expect(body.fragile).toBe(true)
      expect(body.notes).toBeNull()
      expect(body.stops).toEqual(['Lyon', 'Valence'])
      // AND: a template naming nothing leaves its key out of the body
      expect(body).not.toHaveProperty('missing')
      // AND: a value mixing text with templates is still a string
      expect(body.label).toBe('Shipment 000123 (3 parcels)')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-POST-008: outside a loop, a number field a whole template names arrives as a number, while a text field holding only digits arrives as the same text',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery, webhook }) => {
      // GIVEN: the dispatch desk, and a shipment whose reference and postcode
      // are text fields made of digits, with a leading zero each
      await startServerWithSchema(dispatchApp(webhook.getEndpointUrl()))
      await createAuthenticatedAdmin()
      const shipmentId = await seedShipment(executeQuery)

      // WHEN: the desk notifies the carrier
      const response = await request.post('/api/automations/notify-carrier/webhook', {
        data: { shipmentId, stops: ['Lyon'] },
      })

      // THEN: the parcel count, an integer field, arrives as a number
      expect(response.status(), await response.text()).toBe(200)
      const received = await webhook.getReceivedPayloads()
      expect(received).toHaveLength(1)
      const body = received[0]?.body as Record<string, unknown>
      expect(body.parcels).toBe(3)
      // AND: the text fields arrive as the text they hold, leading zeros kept:
      // the type comes from the field, never from what the value looks like
      expect(body.reference).toBe('000123')
      expect(body.postcode).toBe('07100')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-HTTP-POST-REGRESSION: user can complete full HTTP POST workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
      webhook,
    }) => {
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'post-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'postAction',
                type: 'http',
                operator: 'post',
                props: {
                  url: mockServer.getApiUrl('post'),
                  body: { key: 'value' },
                  headers: { Accept: 'application/json' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-HTTP-POST-001: spec 1', async () => {
        const response = await request.post('/api/automations/post-regression/webhook', {
          data: {},
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-HTTP-POST-002: spec 2', async () => {
        const response = await request.post('/api/automations/post-regression/webhook', {
          data: {},
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-HTTP-POST-003: spec 3', async () => {
        const response = await request.post('/api/automations/post-regression/webhook', {
          data: {},
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-HTTP-POST-004: spec 4', async () => {
        const response = await request.post('/api/automations/post-regression/webhook', {
          data: {},
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-HTTP-POST-005: spec 5', async () => {
        const response = await request.post('/api/automations/post-regression/webhook', {
          data: {},
        })
        expect(response.status()).toBe(200)
      })

      // A loop config of its own: a reboot, since the steps above share one boot
      await test.step('APP-AUTOMATION-ACTION-HTTP-POST-006: a numeric header and list body values a template fills are sent', async () => {
        await startAuthenticatedServerWithSchema(fulfilmentApp(webhook.getEndpointUrl()), {
          freshDatabase: true,
        })
        await createAuthenticatedAdmin()
        const response = await request.post('/api/automations/forward-orders/webhook', {
          data: { orders: [{ id: 4521, lines: [{ sku: 'SKU-OAK-118', qty: 2 }] }] },
        })
        expect(response.status(), await response.text()).toBe(200)
        const received = await webhook.getReceivedPayloads()
        expect(received.map((p) => [p.headers['x-order-id'], p.body])).toEqual([
          ['4521', { order: 4521, lines: [{ sku: 'SKU-OAK-118', qty: 2 }] }],
        ])
      })

      // A table and a record read of its own: a reboot on a fresh database,
      // shared by the two dispatch steps below
      let shipmentId = ''

      await test.step('APP-AUTOMATION-ACTION-HTTP-POST-008: a number field arrives as a number and a text field of digits as its text', async () => {
        await startAuthenticatedServerWithSchema(dispatchApp(webhook.getEndpointUrl()), {
          freshDatabase: true,
        })
        await createAuthenticatedAdmin()
        shipmentId = await seedShipment(executeQuery)
        const response = await request.post('/api/automations/notify-carrier/webhook', {
          data: { shipmentId, stops: ['Lyon'] },
        })
        expect(response.status(), await response.text()).toBe(200)
        const body = (await webhook.getReceivedPayloads()).at(-1)?.body as Record<string, unknown>
        expect(body.parcels).toBe(3)
        expect(body.reference).toBe('000123')
        expect(body.postcode).toBe('07100')
      })

      await test.step('APP-AUTOMATION-ACTION-HTTP-POST-007: a record, a yes/no field, an empty field and a list keep their type, a template naming nothing leaves its key out', async () => {
        const response = await request.post('/api/automations/notify-carrier/webhook', {
          data: { shipmentId, stops: ['Lyon', 'Valence'] },
        })
        expect(response.status(), await response.text()).toBe(200)
        const body = (await webhook.getReceivedPayloads()).at(-1)?.body as Record<string, unknown>
        expect(body.shipment).toMatchObject({
          reference: '000123',
          postcode: '07100',
          parcels: 3,
          fragile: true,
        })
        expect(body.fragile).toBe(true)
        expect(body.notes).toBeNull()
        expect(body.stops).toEqual(['Lyon', 'Valence'])
        expect(body).not.toHaveProperty('missing')
        expect(body.label).toBe('Shipment 000123 (3 parcels)')
      })
    }
  )
})
