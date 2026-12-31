/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for HTTP Action — encoded query parameters
 *
 * Source: docs/user-stories/as-developer/automations/actions/http/query.md
 * User Story: US-AUTOMATIONS-ACTIONS-HTTP-QUERY
 * Decision: DEC-158
 *
 * Each spec reads the RAW query string the mock API received (`search`, never decoded by the
 * fixture): a parsed map would turn an unencoded `+` into a space and hide it. Each also decodes
 * the raw string back and compares it with the value that was sent — encoded bytes that do not
 * decode to the original are as wrong as none at all.
 */

type QueryValue = string | number | boolean
type Query = Readonly<Record<string, QueryValue | readonly QueryValue[]>>

/** A lead-intake webhook that looks the lead up in the CRM before anything else. */
const leadLookupApp = (url: string, query: Query): AppEncoded => ({
  name: 'atelier-marceau',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  automations: [
    {
      name: 'lookup-lead',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [{ name: 'findLead', type: 'http', operator: 'get', props: { url, query } }],
    },
  ],
})

test.describe('US-AUTOMATIONS-ACTIONS-HTTP-QUERY: Pass Query Parameters as Values, Not as Text Glued Into the URL', () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-ACTION-HTTP-QUERY-001: should percent-encode a templated query value holding plus, at, ampersand and spaces so it decodes back intact',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, mockServer }) => {
      // GIVEN: A lookup whose search values come from the incoming lead
      await startServerWithSchema(
        leadLookupApp(mockServer.getApiUrl('v1/leads'), {
          email: '{{trigger.data.body.email}}',
          company: '{{trigger.data.body.company}}',
        })
      )

      // WHEN: A lead arrives whose email holds a `+` and whose company holds
      // an `&` and spaces
      const response = await request.post('/api/automations/lookup-lead/webhook', {
        data: { email: 'claire+devis@atelier.example', company: 'Dupont & Fils Menuiserie' },
      })
      expect(response.status()).toBe(200)

      // THEN: The API received two parameters, each percent-encoded, and each
      // decodes back to exactly what the lead typed
      const [call] = await mockServer.getApiRequests()
      expect(call?.search).toContain('email=claire%2Bdevis%40atelier.example')
      expect(call?.search).not.toContain('Dupont & Fils')
      const received = new URLSearchParams(call?.search ?? '')
      expect([...received.keys()]).toEqual(['email', 'company'])
      expect(received.get('email')).toBe('claire+devis@atelier.example')
      expect(received.get('company')).toBe('Dupont & Fils Menuiserie')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-QUERY-002: should append the query parameters after those already in the url',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, mockServer }) => {
      // GIVEN: A url that already pins the API version in its query string,
      // and one more parameter given as a value
      await startServerWithSchema(
        leadLookupApp(`${mockServer.getApiUrl('v1/leads')}?version=2`, {
          email: '{{trigger.data.body.email}}',
        })
      )

      // WHEN: A lead arrives
      await request.post('/api/automations/lookup-lead/webhook', {
        data: { email: 'marc@atelier.example' },
      })

      // THEN: Both parameters arrived, the url's own first
      const [call] = await mockServer.getApiRequests()
      const received = new URLSearchParams(call?.search ?? '')
      expect([...received.entries()]).toEqual([
        ['version', '2'],
        ['email', 'marc@atelier.example'],
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-QUERY-003: should repeat an array key once per item and send numbers and booleans as their literal text',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, mockServer }) => {
      // GIVEN: A lookup filtered on two statuses, a page size and a flag
      await startServerWithSchema(
        leadLookupApp(mockServer.getApiUrl('v1/leads'), {
          status: ['interested', 'contacted'],
          limit: 50,
          archived: false,
        })
      )

      // WHEN: A lead arrives
      await request.post('/api/automations/lookup-lead/webhook', { data: {} })

      // THEN: The array became one parameter per item, in order, and the
      // scalars their literal text
      const [call] = await mockServer.getApiRequests()
      expect(call?.search).toBe('?status=interested&status=contacted&limit=50&archived=false')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-QUERY-004: should send a post action query parameters on the url and its body unchanged',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, mockServer }) => {
      // GIVEN: A lead creation whose campaign travels in the query string, as
      // Lemlist expects, and whose lead travels in the body
      await startServerWithSchema({
        name: 'atelier-marceau',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'add-to-campaign',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'addLead',
                type: 'http',
                operator: 'post',
                props: {
                  url: mockServer.getApiUrl('v1/campaigns/cam_atelier/leads'),
                  query: { deduplicate: true, source: 'site web & salon' },
                  body: { email: '{{trigger.data.body.email}}' },
                },
              },
            ],
          },
        ],
      })

      // WHEN: A lead arrives
      await request.post('/api/automations/add-to-campaign/webhook', {
        data: { email: 'claire+salon@atelier.example' },
      })

      // THEN: The query string carries the encoded parameters and the body is
      // the lead, untouched by the query
      const [call] = await mockServer.getApiRequests()
      expect(call?.method).toBe('POST')
      const received = new URLSearchParams(call?.search ?? '')
      expect(received.get('deduplicate')).toBe('true')
      expect(received.get('source')).toBe('site web & salon')
      expect(call?.body).toEqual({ email: 'claire+salon@atelier.example' })
    }
  )

  // ─── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-ACTION-HTTP-QUERY-REGRESSION: an automation can call a search endpoint with encoded query parameters',
    { tag: ['@regression', '@domain:automations'] },
    async ({ startServerWithSchema, request, mockServer }) => {
      await startServerWithSchema(
        leadLookupApp(`${mockServer.getApiUrl('v1/leads')}?version=2`, {
          email: '{{trigger.data.body.email}}',
          status: ['interested', 'contacted'],
          limit: 50,
        })
      )
      await request.post('/api/automations/lookup-lead/webhook', {
        data: { email: 'claire+devis@atelier.example' },
      })
      const [call] = await mockServer.getApiRequests()
      const received = new URLSearchParams(call?.search ?? '')

      await test.step('APP-AUTOMATION-ACTION-HTTP-QUERY-001: Encode a templated value', async () => {
        expect(call?.search).toContain('email=claire%2Bdevis%40atelier.example')
        expect(received.get('email')).toBe('claire+devis@atelier.example')
      })

      await test.step('APP-AUTOMATION-ACTION-HTTP-QUERY-002: Keep the url own parameters first', async () => {
        expect([...received.keys()][0]).toBe('version')
      })

      await test.step('APP-AUTOMATION-ACTION-HTTP-QUERY-003: Repeat array keys, keep literals', async () => {
        expect(received.getAll('status')).toEqual(['interested', 'contacted'])
        expect(received.get('limit')).toBe('50')
      })

      await test.step('APP-AUTOMATION-ACTION-HTTP-QUERY-004: Keep a post body unchanged', async () => {
        await mockServer.clear()
        await startServerWithSchema({
          name: 'atelier-marceau',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'add-to-campaign',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'addLead',
                  type: 'http',
                  operator: 'post',
                  props: {
                    url: mockServer.getApiUrl('v1/campaigns/cam_atelier/leads'),
                    query: { source: 'site web & salon' },
                    body: { email: 'claire@atelier.example' },
                  },
                },
              ],
            },
          ],
        })
        await request.post('/api/automations/add-to-campaign/webhook', { data: {} })
        const [post] = await mockServer.getApiRequests()
        expect(new URLSearchParams(post?.search ?? '').get('source')).toBe('site web & salon')
        expect(post?.body).toEqual({ email: 'claire@atelier.example' })
      })
    }
  )
})
