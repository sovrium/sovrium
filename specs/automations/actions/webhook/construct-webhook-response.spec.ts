/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Webhook Response Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-WEBHOOK-RESPONSE
 */

/**
 * A deals table and a public webhook that reads one deal, then answers with
 * the whole record, one field of each JSON type, a field holding no value, a
 * path naming nothing, and a sentence mixing text with templates. A second
 * webhook answers with a body that is entirely one path naming nothing. A
 * third, called with GET, reads the deal named in its query string and
 * answers with a redirect whose `Location` is built from that record and
 * from the query.
 */
const typedResponseApp = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'deals',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'amount', type: 'integer' as const },
        { id: 3, name: 'won', type: 'checkbox' as const },
        { id: 4, name: 'notes', type: 'long-text' as const },
      ],
    },
  ],
  automations: [
    {
      name: 'deal-lookup',
      trigger: { type: 'webhook' as const, method: 'POST' },
      actions: [
        {
          name: 'lookup',
          type: 'record' as const,
          operator: 'read' as const,
          props: { table: 'deals', id: '{{trigger.data.dealId}}' },
        },
        {
          name: 'answer',
          type: 'webhook' as const,
          operator: 'response' as const,
          props: {
            status: 200,
            body: {
              deal: '{{steps.lookup.record}}',
              amount: '{{steps.lookup.record.amount}}',
              won: '{{ steps.lookup.record.won }}',
              notes: '{{steps.lookup.record.notes}}',
              missing: '{{steps.lookup.record.nothingHere}}',
              label: 'Deal: {{steps.lookup.record.name}} ({{steps.lookup.record.amount}})',
            },
          },
        },
      ],
    },
    {
      name: 'deal-blank',
      trigger: { type: 'webhook' as const, method: 'POST' },
      actions: [
        {
          name: 'answer',
          type: 'webhook' as const,
          operator: 'response' as const,
          props: { status: 202, body: '{{trigger.data.nothingHere}}' },
        },
      ],
    },
    {
      name: 'deal-redirect',
      trigger: { type: 'webhook' as const, method: 'GET' },
      actions: [
        {
          name: 'lookup',
          type: 'record' as const,
          operator: 'read' as const,
          props: { table: 'deals', id: '{{trigger.data.query.deal}}' },
        },
        {
          name: 'redirect',
          type: 'webhook' as const,
          operator: 'response' as const,
          props: {
            status: 302,
            headers: {
              Location:
                'https://partner.example.com/deals/{{steps.lookup.record.id}}/thanks?ref={{trigger.data.query.ref}}&src=webhook#signed',
            },
          },
        },
      ],
    },
  ],
} as never

test.describe('US-AUTOMATIONS-ACTIONS-WEBHOOK-RESPONSE: Construct Webhook Response', () => {
  test(
    'APP-AUTOMATION-ACTION-WEBHOOK-RESPONSE-001: Webhook response action constructs custom response for synchronous triggers',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation that constructs a custom webhook response
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'sync-webhook',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'respondToWebhook',
                type: 'webhook',
                operator: 'response',
                props: {
                  status: 200,
                  body: { success: true, userId: '{{trigger.data.userId}}' },
                  headers: { 'X-Request-Id': '{{trigger.headers.x-request-id}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A synchronous webhook triggers the automation
      const response = await request.post('/api/automations/sync-webhook/webhook', {
        data: { userId: 'user-99' },
        headers: { 'x-request-id': 'req-abc-123' },
      })

      // THEN: The custom response is returned with resolved template variables
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.success).toBe(true)
      expect(body.userId).toBe('user-99')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-WEBHOOK-RESPONSE-002: a body value that is exactly one template keeps the type of the value it names, and a value mixing text with a template stays text',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: A deals table and a webhook that reads one deal and answers
      // with the whole record, single fields of each type, and a sentence
      await startServerWithSchema(typedResponseApp)
      await createAuthenticatedAdmin()
      await executeQuery(
        "INSERT INTO deals (name, amount, won, notes) VALUES ('Acme renewal', 1200, true, NULL)"
      )
      const [deal] = (await executeQuery("SELECT id FROM deals WHERE name = 'Acme renewal'"))
        .rows as { id: number | string }[]

      // WHEN: The webhook's caller asks for that deal
      const response = await request.post('/api/automations/deal-lookup/webhook', {
        data: { dealId: String(deal!.id) },
      })

      // THEN: Each single-template value arrives with its own JSON type
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(typeof body.deal).toBe('object')
      expect(body.deal).toMatchObject({ name: 'Acme renewal', amount: 1200, won: true })
      expect(body.amount).toBe(1200)
      expect(body.won).toBe(true)
      expect(body.notes).toBeNull()
      // AND: A template naming nothing leaves its key out of the body
      expect(body).not.toHaveProperty('missing')
      // AND: A value mixing text with a template is still a string
      expect(body.label).toBe('Deal: Acme renewal (1200)')

      // WHEN: A webhook whose whole body is one path naming nothing is called
      const blank = await request.post('/api/automations/deal-blank/webhook', {
        data: { dealId: String(deal!.id) },
      })

      // THEN: It answers its declared status with an empty object, not an
      // empty string and not null
      expect(blank.status()).toBe(202)
      expect(await blank.json()).toEqual({})
    }
  )

  test(
    'APP-AUTOMATION-ACTION-WEBHOOK-RESPONSE-003: a webhook response with status 302 and a templated Location header redirects the caller to exactly that address',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: A webhook called with GET that reads the deal named in its
      // query string and answers 302 with a Location built from the record
      // and from the query
      await startServerWithSchema(typedResponseApp)
      await createAuthenticatedAdmin()
      await executeQuery(
        "INSERT INTO deals (name, amount, won, notes) VALUES ('Acme renewal', 1200, true, NULL)"
      )
      const [deal] = (await executeQuery("SELECT id FROM deals WHERE name = 'Acme renewal'"))
        .rows as { id: number | string }[]

      // WHEN: A client that does not follow redirects calls the webhook
      const response = await request.get(
        `/api/automations/deal-redirect/webhook?deal=${deal!.id}&ref=newsletter`,
        { maxRedirects: 0 }
      )

      // THEN: It receives the 302 with the Location resolved from the record
      // and the query, absolute URL, query string and fragment intact
      expect(response.status()).toBe(302)
      expect(response.headers()['location']).toBe(
        `https://partner.example.com/deals/${deal!.id}/thanks?ref=newsletter&src=webhook#signed`
      )
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-WEBHOOK-RESPONSE-REGRESSION: user can complete full webhook response workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      const typedApp = typedResponseApp as unknown as {
        readonly automations: readonly unknown[]
      }
      await startServerWithSchema({
        ...typedApp,
        automations: [
          ...typedApp.automations,
          {
            name: 'response-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'respond',
                type: 'webhook',
                operator: 'response',
                props: { status: 200, body: { ok: true } },
              },
            ],
          },
        ],
      } as never)
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-WEBHOOK-RESPONSE-001: constructs custom response', async () => {
        const response = await request.post('/api/automations/response-regression/webhook', {
          data: {},
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-WEBHOOK-RESPONSE-002: single-template values keep their type', async () => {
        await executeQuery(
          "INSERT INTO deals (name, amount, won, notes) VALUES ('Acme renewal', 1200, true, NULL)"
        )
        const [deal] = (await executeQuery("SELECT id FROM deals WHERE name = 'Acme renewal'"))
          .rows as { id: number | string }[]
        const response = await request.post('/api/automations/deal-lookup/webhook', {
          data: { dealId: String(deal!.id) },
        })
        const body = await response.json()
        expect(body.deal).toMatchObject({ name: 'Acme renewal', amount: 1200, won: true })
        expect(body.amount).toBe(1200)
        expect(body.won).toBe(true)
        expect(body.notes).toBeNull()
        expect(body).not.toHaveProperty('missing')
        expect(body.label).toBe('Deal: Acme renewal (1200)')
        const blank = await request.post('/api/automations/deal-blank/webhook', {
          data: { dealId: String(deal!.id) },
        })
        expect(blank.status()).toBe(202)
        expect(await blank.json()).toEqual({})
      })

      await test.step('APP-AUTOMATION-ACTION-WEBHOOK-RESPONSE-003: a 302 with a templated Location redirects', async () => {
        const [deal] = (await executeQuery("SELECT id FROM deals WHERE name = 'Acme renewal'"))
          .rows as { id: number | string }[]
        const response = await request.get(
          `/api/automations/deal-redirect/webhook?deal=${deal!.id}&ref=newsletter`,
          { maxRedirects: 0 }
        )
        expect(response.status()).toBe(302)
        expect(response.headers()['location']).toBe(
          `https://partner.example.com/deals/${deal!.id}/thanks?ref=newsletter&src=webhook#signed`
        )
      })
    }
  )
})
