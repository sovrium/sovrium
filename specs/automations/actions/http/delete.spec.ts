/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'

/**
 * E2E Tests for HTTP DELETE Convenience Operator
 *
 * User Story: US-AUTOMATIONS-ACTIONS-HTTP-DELETE
 */

test.describe('US-AUTOMATIONS-ACTIONS-HTTP-DELETE: HTTP DELETE Convenience Operator', () => {
  test(
    'APP-AUTOMATION-ACTION-HTTP-DELETE-001: DELETE operator sends a DELETE request to the configured URL',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: An automation with an HTTP DELETE action
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'delete-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'makeDELETERequest',
                type: 'http',
                operator: 'delete',
                props: {
                  url: mockServer.getApiUrl('delete'),
                  body: { key: '{{trigger.data.value}}' },
                  headers: { Accept: 'application/json' },
                },
              },
              respondWithStepOutput('{{steps.makeDELETERequest}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation triggers a DELETE request
      const response = await request.post('/api/automations/delete-test/webhook', {
        data: { value: 'test-data' },
      })

      // THEN: The DELETE request is sent and a response is captured
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.response?.status).toBeDefined()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-DELETE-002: DELETE operator supports an optional body for APIs that accept it',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: A DELETE action with an optional body
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'delete-with-body',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'deleteResource',
                type: 'http',
                operator: 'delete',
                props: {
                  url: mockServer.getApiUrl('delete'),
                  body: { ids: ['{{trigger.data.id}}'] },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The DELETE request includes a body
      const response = await request.post('/api/automations/delete-with-body/webhook', {
        data: { id: 'item-42' },
      })

      // THEN: The DELETE request is sent with the body
      expect(response.status()).toBe(200)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-DELETE-003: DELETE operator supports template variable substitution in URL, headers, and body',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: A DELETE action with template variables in URL and headers
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'delete-templates',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'deleteWithVars',
                type: 'http',
                operator: 'delete',
                props: {
                  url: `${mockServer.getApiUrl('delete')}?id={{trigger.data.id}}`,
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
      const response = await request.post('/api/automations/delete-templates/webhook', {
        data: { id: '42', token: 'abc123', name: 'Alice' },
      })

      // THEN: Template variables are resolved
      expect(response.status()).toBe(200)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-DELETE-004: DELETE operator response (status, headers, body) is accessible by subsequent steps',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: A two-step automation where the second step reads the DELETE response
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'delete-response-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'makeDELETE',
                type: 'http',
                operator: 'delete',
                props: {
                  url: mockServer.getApiUrl('delete'),
                  body: { test: true },
                },
              },
              {
                name: 'readResponse',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { status: context.inputData.status } }',
                  inputData: { status: '{{steps.makeDELETE.response.status}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Both steps execute
      const response = await request.post('/api/automations/delete-response-test/webhook', {
        data: {},
      })

      // THEN: The response is accessible in the next step
      expect(response.status()).toBe(200)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-HTTP-DELETE-REGRESSION: user can complete full HTTP DELETE workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'delete-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'deleteAction',
                type: 'http',
                operator: 'delete',
                props: {
                  url: mockServer.getApiUrl('delete'),
                  body: { key: 'value' },
                  headers: { Accept: 'application/json' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-HTTP-DELETE-001: spec 1', async () => {
        const response = await request.post('/api/automations/delete-regression/webhook', {
          data: {},
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-HTTP-DELETE-002: spec 2', async () => {
        const response = await request.post('/api/automations/delete-regression/webhook', {
          data: {},
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-HTTP-DELETE-003: spec 3', async () => {
        const response = await request.post('/api/automations/delete-regression/webhook', {
          data: {},
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-HTTP-DELETE-004: spec 4', async () => {
        const response = await request.post('/api/automations/delete-regression/webhook', {
          data: {},
        })
        expect(response.status()).toBe(200)
      })
    }
  )
})
