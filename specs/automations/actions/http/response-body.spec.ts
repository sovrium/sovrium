/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for HTTP Action — JSON-parsed response body
 *
 * User Story: US-AUTOMATIONS-ACTIONS-HTTP-RESPONSE-BODY
 * Source: docs/user-stories/as-developer/automations/actions/http/response-body.md
 *
 * Contract: when an http/* action receives a JSON response (Content-Type
 * application/json, or a body that parses as JSON), the action exposes a
 * STRUCTURED, JSON-parsed `body` in its output so a later step can read a
 * field of the response with `{{steps.<name>.body.<key>}}`. The RAW response
 * text remains available for back-compat at `{{steps.<name>.response.body}}`.
 */

test.describe('US-AUTOMATIONS-ACTIONS-HTTP-RESPONSE-BODY: JSON-parsed HTTP response body', () => {
  test(
    'APP-AUTOMATION-ACTION-HTTP-RESPONSE-BODY-001: a JSON field of an http/post response is readable by a later step via {{steps.X.body.<key>}}',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: the mock server returns a JSON object for the POST target, and a
      // two-step automation where step1 POSTs to it and step2 writes the
      // response's `url` field into a record.
      await mockServer.seedResponse('create', { url: 'https://x.example/created', id: 42 })

      await startServerWithSchema({
        name: 'http-json-body-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'links',
            fields: [{ id: 1, name: 'created_url', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'capture-json-field',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'step1',
                type: 'http',
                operator: 'post',
                props: {
                  url: mockServer.getApiUrl('create'),
                  body: { name: 'thing' },
                },
              },
              {
                name: 'step2',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'links',
                  // Read a FIELD of the JSON response — only resolvable when
                  // the action exposes a parsed `body` object.
                  data: { created_url: '{{steps.step1.body.url}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: the automation runs
      const response = await request.post('/api/automations/capture-json-field/webhook', {
        data: {},
      })
      expect(response.status()).toBe(200)

      // THEN: the record stored the RESOLVED JSON field value — not empty, not
      // the literal template, not "[object Object]".
      const rows = await executeQuery(`SELECT created_url FROM links`)
      expect(rows.rows).toHaveLength(1)
      const stored = String(rows.rows[0]?.created_url ?? '')
      expect(stored).toBe('https://x.example/created')
      expect(stored).not.toBe('')
      expect(stored).not.toContain('{{')
      expect(stored).not.toContain('[object Object]')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-RESPONSE-BODY-002: a nested JSON field of an http/get response is readable via {{steps.X.body.<a>.<b>}}',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: the mock server returns a nested JSON object for a GET target.
      await mockServer.seedResponse('profile', {
        user: { email: 'parsed@example.com', id: 7 },
      })

      await startServerWithSchema({
        name: 'http-json-nested-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [{ id: 1, name: 'email', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'capture-nested-json',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'fetchProfile',
                type: 'http',
                operator: 'get',
                props: { url: mockServer.getApiUrl('profile') },
              },
              {
                name: 'saveContact',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'contacts',
                  data: { email: '{{steps.fetchProfile.body.user.email}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: the automation runs
      const response = await request.post('/api/automations/capture-nested-json/webhook', {
        data: {},
      })
      expect(response.status()).toBe(200)

      // THEN: the nested JSON leaf was resolved and stored.
      const rows = await executeQuery(`SELECT email FROM contacts`)
      expect(rows.rows).toHaveLength(1)
      expect(String(rows.rows[0]?.email ?? '')).toBe('parsed@example.com')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-RESPONSE-BODY-003: the RAW response text stays available at {{steps.X.response.body}} for back-compat',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: the mock server returns a JSON object; the automation writes the RAW response text
      // (the back-compat path) into a record. The parsed `body` leaves the raw text readable
      // beside it.
      await mockServer.seedResponse('echo', { ok: true, id: 99 })

      await startServerWithSchema({
        name: 'http-rawbody-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'raw_log',
            fields: [{ id: 1, name: 'payload', type: 'long-text' }],
          },
        ],
        automations: [
          {
            name: 'capture-raw-body',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'step1',
                type: 'http',
                operator: 'post',
                props: { url: mockServer.getApiUrl('echo'), body: { ping: 1 } },
              },
              {
                name: 'step2',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'raw_log',
                  data: { payload: '{{steps.step1.response.body}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: the automation runs
      const response = await request.post('/api/automations/capture-raw-body/webhook', {
        data: {},
      })
      expect(response.status()).toBe(200)

      // THEN: the raw JSON TEXT is stored verbatim (still a string, contains
      // the serialized keys) — proving the back-compat raw path survives.
      const rows = await executeQuery(`SELECT payload FROM raw_log`)
      expect(rows.rows).toHaveLength(1)
      const stored = String(rows.rows[0]?.payload ?? '')
      expect(stored).toContain('"id"')
      expect(stored).toContain('99')
    }
  )

  // ── @regression test ──────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-HTTP-RESPONSE-BODY-REGRESSION: parsed body + raw body in one workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      await mockServer.seedResponse('combo', { url: 'https://x.example/c', id: 5 })

      await startServerWithSchema({
        name: 'http-json-body-regression',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'links',
            fields: [
              { id: 1, name: 'created_url', type: 'single-line-text' },
              { id: 2, name: 'raw', type: 'long-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'combo',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'step1',
                type: 'http',
                operator: 'post',
                props: { url: mockServer.getApiUrl('combo'), body: { name: 'x' } },
              },
              {
                name: 'step2',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'links',
                  data: {
                    created_url: '{{steps.step1.body.url}}',
                    raw: '{{steps.step1.response.body}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-HTTP-RESPONSE-BODY-001: parsed JSON field is readable via {{steps.X.body.<key>}}', async () => {
        const response = await request.post('/api/automations/combo/webhook', { data: {} })
        expect(response.status()).toBe(200)
        const rows = await executeQuery(`SELECT created_url FROM links`)
        expect(rows.rows).toHaveLength(1)
        expect(String(rows.rows[0]?.created_url ?? '')).toBe('https://x.example/c')
      })

      await test.step('APP-AUTOMATION-ACTION-HTTP-RESPONSE-BODY-002: nested parsed JSON field resolves (asserted in the per-spec test)', async () => {
        // Detail asserted in the per-spec test; consolidated step reference for regression coverage.
      })

      await test.step('APP-AUTOMATION-ACTION-HTTP-RESPONSE-BODY-003: raw response text stays available at {{steps.X.response.body}}', async () => {
        const rows = await executeQuery(`SELECT raw FROM links`)
        const stored = String(rows.rows[0]?.raw ?? '')
        expect(stored).toContain('"id"')
        expect(stored).toContain('5')
      })
    }
  )
})
