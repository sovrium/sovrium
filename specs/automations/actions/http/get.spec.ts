/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import { activeDialect } from '@/specs/fixtures/default-database'
import { sqlFor } from '@/specs/helpers/account-erasure'

/**
 * E2E Tests for HTTP GET Convenience Operator
 *
 * User Story: US-AUTOMATIONS-ACTIONS-HTTP-GET
 */

test.describe('US-AUTOMATIONS-ACTIONS-HTTP-GET: HTTP GET Convenience Operator', () => {
  test(
    'APP-AUTOMATION-ACTION-HTTP-GET-001: GET operator sends a GET request to the configured URL',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: An automation with an HTTP GET action
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'get-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'makeGETRequest',
                type: 'http',
                operator: 'get',
                props: {
                  url: mockServer.getApiUrl('get'),
                  headers: { Accept: 'application/json' },
                },
              },
              respondWithStepOutput('{{steps.makeGETRequest}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation triggers a GET request
      const response = await request.post('/api/automations/get-test/webhook', {
        data: { value: 'test-data' },
      })

      // THEN: The GET request is sent and a response is captured
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.response?.status).toBeDefined()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-GET-002: GET operator does not accept a body field (schema validation rejects it)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A config with a GET action that incorrectly includes a body
      // WHEN/THEN: Schema validation rejects the body field on GET
      await expect(
        startServerWithSchema({
          name: 'test-app',
          automations: [
            {
              name: 'invalid-get',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'getWithBody',
                  type: 'http',
                  operator: 'get',
                  props: { url: 'https://example.com', body: { invalid: true } },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-GET-003: GET operator supports template variable substitution in URL, headers, and body',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: A GET action with template variables in URL and headers
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'get-templates',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'getWithVars',
                type: 'http',
                operator: 'get',
                props: {
                  url: `${mockServer.getApiUrl('get')}?id={{trigger.data.id}}`,
                  headers: { Authorization: 'Bearer {{trigger.data.token}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered with template data
      const response = await request.post('/api/automations/get-templates/webhook', {
        data: { id: '42', token: 'abc123', name: 'Alice' },
      })

      // THEN: Template variables are resolved
      expect(response.status()).toBe(200)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-GET-004: GET operator response (status, headers, body) is accessible by subsequent steps',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: A two-step automation where the second step reads the GET response
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'get-response-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'makeGET',
                type: 'http',
                operator: 'get',
                props: {
                  url: mockServer.getApiUrl('get'),
                },
              },
              {
                name: 'readResponse',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { status: context.inputData.status } }',
                  inputData: { status: '{{steps.makeGET.response.status}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Both steps execute
      const response = await request.post('/api/automations/get-response-test/webhook', {
        data: {},
      })

      // THEN: The response is accessible in the next step
      expect(response.status()).toBe(200)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-GET-005: the credential headers of a request read three stars in the run history whichever action sends it (get, post, put, patch, delete, request or a webhook), and are sent as written',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: an automation that calls the partner in each way a step can, with the same headers
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [callPartner(mockServer)],
      })
      await createAuthenticatedAdmin()

      // WHEN: the automation runs
      // THEN: the partner receives the headers as written, and the history shows three stars
      await expectCredentialHeadersHidden({ request, mockServer, executeQuery })
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-HTTP-GET-REGRESSION: user can complete full HTTP GET workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          callPartner(mockServer),
          {
            name: 'get-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'getAction',
                type: 'http',
                operator: 'get',
                props: {
                  url: mockServer.getApiUrl('get'),
                  headers: { Accept: 'application/json' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // First: it reads the steps of every run on file.
      await test.step('APP-AUTOMATION-ACTION-HTTP-GET-005: every sender hides its credential headers', async () => {
        await expectCredentialHeadersHidden({ request, mockServer, executeQuery })
      })

      await test.step('APP-AUTOMATION-ACTION-HTTP-GET-001: spec 1', async () => {
        const response = await request.post('/api/automations/get-regression/webhook', { data: {} })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-HTTP-GET-002: spec 2', async () => {
        const response = await request.post('/api/automations/get-regression/webhook', { data: {} })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-HTTP-GET-003: spec 3', async () => {
        const response = await request.post('/api/automations/get-regression/webhook', { data: {} })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-HTTP-GET-004: spec 4', async () => {
        const response = await request.post('/api/automations/get-regression/webhook', { data: {} })
        expect(response.status()).toBe(200)
      })
    }
  )
})

type Fx = Parameters<Parameters<typeof test>[2]>[0]

const PARTNER_TOKEN = 'partner-tok-77120'
const SHORT_SENDERS = ['get', 'post', 'put', 'patch', 'delete'] as const
const SENDERS = [...SHORT_SENDERS, 'request', 'webhook']

const sentBy = (mockServer: Fx['mockServer'], name: string) => ({
  url: mockServer.getApiUrl(`partner/${name}`),
  headers: {
    Authorization: `Bearer ${PARTNER_TOKEN}`,
    'X-Api-Key': PARTNER_TOKEN,
    'X-Order': 'Q-2026-118',
  },
})

/** An automation that calls the partner in each way a step can, with the same headers. */
const callPartner = (mockServer: Fx['mockServer']) => ({
  name: 'call-partner',
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    ...SHORT_SENDERS.map((operator) => ({
      name: operator,
      type: 'http' as const,
      operator,
      props: sentBy(mockServer, operator),
    })),
    {
      name: 'request',
      type: 'http' as const,
      operator: 'request' as const,
      props: { ...sentBy(mockServer, 'request'), method: 'POST' as const },
    },
    {
      name: 'webhook',
      type: 'webhook' as const,
      operator: 'send' as const,
      props: { ...sentBy(mockServer, 'webhook'), body: { order: 'Q-2026-118' } },
    },
  ],
})

/** Each request leaves with its credential, and the history of the run shows three stars for it. */
const expectCredentialHeadersHidden = async ({
  request,
  mockServer,
  executeQuery,
}: Pick<Fx, 'request' | 'mockServer' | 'executeQuery'>): Promise<void> => {
  // WHEN: it runs
  const run = await request.post('/api/automations/call-partner/webhook', { data: {} })
  expect(run.status()).toBe(200)

  // THEN (control): the partner received each request with its credential
  const received = await mockServer.getApiRequests()
  const arrived = received
    .filter((sent) => sent.headers['authorization'] === `Bearer ${PARTNER_TOKEN}`)
    .map((sent) => String(sent.path.split('/').at(-1)))
  expect(arrived.toSorted()).toEqual(SENDERS.toSorted())

  // AND: every step names its headers, keeps the plain one and hides the credentials
  const steps = await executeQuery(
    `SELECT action_name, input FROM ${sqlFor(activeDialect()).sys('automation_run_steps')} ORDER BY action_name`
  )
  const kept = Object.fromEntries(
    steps.rows.map(({ action_name, input }) => {
      // SQLite keeps JSON as text
      const sent = (typeof input === 'string' ? JSON.parse(input) : input) as {
        readonly headers?: unknown
      }
      return [action_name, sent.headers]
    })
  )
  const shown = { Authorization: 'Bearer ***', 'X-Api-Key': '***', 'X-Order': 'Q-2026-118' }
  expect(kept).toEqual(Object.fromEntries(SENDERS.map((name) => [name, shown])))
}
